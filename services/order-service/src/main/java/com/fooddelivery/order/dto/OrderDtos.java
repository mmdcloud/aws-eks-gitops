package com.fooddelivery.order.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

public class OrderDtos {

    public record CheckoutRequest(
            UUID userId,
            String userEmail,
            @NotBlank String deliveryAddress,
            @NotNull Double deliveryLat,
            @NotNull Double deliveryLng,
            String paymentMethod,
            String idempotencyKey
    ) {}

    public record CartItemDto(
            String itemId,
            String name,
            Integer quantity,
            BigDecimal unitPrice,
            Integer prepTimeMinutes
    ) {}

    public record CartResponse(
            String userId,
            String restaurantId,
            String restaurantName,
            Double restaurantLat,
            Double restaurantLng,
            List<CartItemDto> items,
            BigDecimal subtotal
    ) {}

    public record PricingRequest(
            double restaurantLat,
            double restaurantLng,
            double deliveryLat,
            double deliveryLng,
            double subtotal,
            int itemCount,
            int prepTimeMinutes
    ) {}

    public record PricingResponse(
            double distanceKm,
            double surgeMultiplier,
            BigDecimal deliveryFee,
            int etaMinutes,
            BigDecimal totalAmount
    ) {}

    public record PaymentChargeRequest(
            UUID orderId,
            UUID userId,
            BigDecimal amount,
            String currency,
            String idempotencyKey,
            String paymentMethod
    ) {}

    public record PaymentChargeResponse(
            UUID paymentId,
            UUID orderId,
            String status,
            String failureReason
    ) {}

    public record OrderPaidEvent(
            String eventType,
            String eventId,
            String timestamp,
            String orderId,
            String userId,
            String userEmail,
            String restaurantId,
            String restaurantName,
            Double restaurantLat,
            Double restaurantLng,
            String deliveryAddress,
            Double deliveryLat,
            Double deliveryLng,
            BigDecimal totalAmount,
            List<CartItemDto> items
    ) {}

    public record OrderStatusEvent(
            String eventType,
            String eventId,
            String timestamp,
            String orderId,
            String userId,
            String driverId,
            String driverName,
            String deliveredAt
    ) {}
}
