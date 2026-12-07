package com.fooddelivery.order.service;

import com.fooddelivery.order.config.AppConfig;
import com.fooddelivery.order.dto.OrderDtos.*;
import com.fooddelivery.order.model.Order;
import com.fooddelivery.order.model.OrderItem;
import com.fooddelivery.order.repository.OrderRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Service
public class OrderOrchestratorService {

    private static final Logger log = LoggerFactory.getLogger(OrderOrchestratorService.class);

    private final OrderRepository orderRepository;
    private final RestClient restClient;
    private final RetryHelper retryHelper;
    private final RabbitTemplate rabbitTemplate;
    private final String cartServiceUrl;
    private final String pricingServiceUrl;
    private final String paymentServiceUrl;

    public OrderOrchestratorService(
            OrderRepository orderRepository,
            RestClient restClient,
            RetryHelper retryHelper,
            RabbitTemplate rabbitTemplate,
            @Value("${services.cart-url}") String cartServiceUrl,
            @Value("${services.pricing-url}") String pricingServiceUrl,
            @Value("${services.payment-url}") String paymentServiceUrl
    ) {
        this.orderRepository = orderRepository;
        this.restClient = restClient;
        this.retryHelper = retryHelper;
        this.rabbitTemplate = rabbitTemplate;
        this.cartServiceUrl = cartServiceUrl;
        this.pricingServiceUrl = pricingServiceUrl;
        this.paymentServiceUrl = paymentServiceUrl;
    }

    public Order checkout(UUID userId, String userEmail, CheckoutRequest request) {
        String idempotencyKey = (request.idempotencyKey() != null && !request.idempotencyKey().isBlank())
                ? request.idempotencyKey()
                : UUID.randomUUID().toString();

        Optional<Order> existingOrder = orderRepository.findByIdempotencyKey(idempotencyKey);
        if (existingOrder.isPresent()) {
            return existingOrder.get();
        }

        // 1. Fetch Cart synchronously from cart-service
        CartResponse cart = retryHelper.executeWithRetry("fetch-cart", 3, () ->
                restClient.get()
                        .uri(cartServiceUrl + "/api/cart/" + userId)
                        .retrieve()
                        .body(CartResponse.class)
        );

        if (cart == null || cart.items() == null || cart.items().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cart is empty");
        }

        int totalItems = cart.items().stream().mapToInt(CartItemDto::quantity).sum();
        int maxPrepTime = cart.items().stream()
                .mapToInt(i -> i.prepTimeMinutes() != null ? i.prepTimeMinutes() : 15)
                .max()
                .orElse(15);

        double restaurantLat = cart.restaurantLat() != null ? cart.restaurantLat() : 37.7749;
        double restaurantLng = cart.restaurantLng() != null ? cart.restaurantLng() : -122.4194;

        // 2. Fetch dynamic delivery fee & ETA synchronously from pricing-eta-service
        PricingRequest pricingReq = new PricingRequest(
                restaurantLat,
                restaurantLng,
                request.deliveryLat(),
                request.deliveryLng(),
                cart.subtotal().doubleValue(),
                totalItems,
                maxPrepTime
        );

        PricingResponse pricing = retryHelper.executeWithRetry("calculate-pricing", 3, () ->
                restClient.post()
                        .uri(pricingServiceUrl + "/api/pricing/calculate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(pricingReq)
                        .retrieve()
                        .body(PricingResponse.class)
        );

        if (pricing == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Pricing service unavailable");
        }

        // 3. Persist initial PENDING order
        Order order = new Order();
        order.setUserId(userId);
        order.setUserEmail(userEmail);
        order.setRestaurantId(cart.restaurantId());
        order.setRestaurantName(cart.restaurantName());
        order.setRestaurantLat(restaurantLat);
        order.setRestaurantLng(restaurantLng);
        order.setDeliveryAddress(request.deliveryAddress());
        order.setDeliveryLat(request.deliveryLat());
        order.setDeliveryLng(request.deliveryLng());
        order.setStatus(Order.OrderStatus.PENDING);
        order.setSubtotal(cart.subtotal());
        order.setDeliveryFee(pricing.deliveryFee());
        order.setSurgeMultiplier(BigDecimal.valueOf(pricing.surgeMultiplier()));
        order.setTotalAmount(pricing.totalAmount());
        order.setEstimatedEtaMinutes(pricing.etaMinutes());
        order.setIdempotencyKey(idempotencyKey);

        for (CartItemDto itemDto : cart.items()) {
            OrderItem oi = new OrderItem();
            oi.setOrder(order);
            oi.setItemId(itemDto.itemId());
            oi.setName(itemDto.name());
            oi.setQuantity(itemDto.quantity());
            oi.setUnitPrice(itemDto.unitPrice());
            order.getItems().add(oi);
        }

        Order savedOrder = orderRepository.save(order);

        // 4. Charge user synchronously via payment-service; rollback to CANCELLED on failure
        PaymentChargeRequest chargeReq = new PaymentChargeRequest(
                savedOrder.getId(),
                userId,
                savedOrder.getTotalAmount(),
                "USD",
                "order-pay-" + idempotencyKey,
                request.paymentMethod() != null ? request.paymentMethod() : "CARD"
        );

        PaymentChargeResponse paymentResp;
        try {
            paymentResp = retryHelper.executeWithRetry("charge-payment", 3, () ->
                    restClient.post()
                            .uri(paymentServiceUrl + "/api/payments/charge")
                            .contentType(MediaType.APPLICATION_JSON)
                            .body(chargeReq)
                            .retrieve()
                            .body(PaymentChargeResponse.class)
            );
        } catch (HttpClientErrorException ex) {
            savedOrder.setStatus(Order.OrderStatus.CANCELLED);
            savedOrder.setFailureReason("Payment failed: " + ex.getResponseBodyAsString());
            orderRepository.save(savedOrder);
            throw new ResponseStatusException(HttpStatus.PAYMENT_REQUIRED, "Payment declined; order aborted");
        } catch (Exception ex) {
            savedOrder.setStatus(Order.OrderStatus.CANCELLED);
            savedOrder.setFailureReason("Payment service error: " + ex.getMessage());
            orderRepository.save(savedOrder);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Payment service error; order rolled back");
        }

        if (paymentResp == null || !"SUCCEEDED".equalsIgnoreCase(paymentResp.status())) {
            savedOrder.setStatus(Order.OrderStatus.CANCELLED);
            savedOrder.setFailureReason(paymentResp != null ? paymentResp.failureReason() : "Unknown payment failure");
            orderRepository.save(savedOrder);
            throw new ResponseStatusException(HttpStatus.PAYMENT_REQUIRED, "Payment failed; order aborted");
        }

        // 5. Mark order PAID
        savedOrder.setStatus(Order.OrderStatus.PAID);
        savedOrder.setPaymentId(paymentResp.paymentId());
        Order paidOrder = orderRepository.save(savedOrder);

        // 6. Clear cart synchronously in cart-service
        try {
            retryHelper.executeWithRetry("clear-cart", 3, () -> {
                restClient.delete()
                        .uri(cartServiceUrl + "/api/cart/" + userId)
                        .retrieve()
                        .toBodilessEntity();
                return null;
            });
        } catch (Exception ex) {
            log.warn("Failed to clear cart for user {} after order {}: {}", userId, paidOrder.getId(), ex.getMessage());
        }

        // 7. Publish OrderPaidEvent asynchronously to RabbitMQ
        OrderPaidEvent event = new OrderPaidEvent(
                "OrderPaidEvent",
                UUID.randomUUID().toString(),
                Instant.now().toString(),
                paidOrder.getId().toString(),
                userId.toString(),
                userEmail != null ? userEmail : "",
                paidOrder.getRestaurantId(),
                paidOrder.getRestaurantName(),
                paidOrder.getRestaurantLat(),
                paidOrder.getRestaurantLng(),
                paidOrder.getDeliveryAddress(),
                paidOrder.getDeliveryLat(),
                paidOrder.getDeliveryLng(),
                paidOrder.getTotalAmount(),
                cart.items()
        );
        rabbitTemplate.convertAndSend(AppConfig.EXCHANGE_NAME, AppConfig.ROUTING_ORDER_PAID, event);
        log.info("Published OrderPaidEvent for order {}", paidOrder.getId());

        return paidOrder;
    }
}
