package com.fooddelivery.order.messaging;

import com.fooddelivery.order.config.AppConfig;
import com.fooddelivery.order.dto.OrderDtos.OrderStatusEvent;
import com.fooddelivery.order.model.Order;
import com.fooddelivery.order.repository.OrderRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.UUID;

@Component
public class OrderEventListener {

    private static final Logger log = LoggerFactory.getLogger(OrderEventListener.class);

    private final OrderRepository orderRepository;

    public OrderEventListener(OrderRepository orderRepository) {
        this.orderRepository = orderRepository;
    }

    @RabbitListener(queues = AppConfig.QUEUE_ORDER_PREPARING)
    @Transactional
    public void handleOrderPreparing(OrderStatusEvent event) {
        log.info("Received OrderPreparing event for order {}", event.orderId());
        orderRepository.findById(UUID.fromString(event.orderId())).ifPresent(order -> {
            if (order.getStatus() == Order.OrderStatus.PAID) {
                order.setStatus(Order.OrderStatus.PREPARING);
                orderRepository.save(order);
            }
        });
    }

    @RabbitListener(queues = AppConfig.QUEUE_ORDER_OUT_FOR_DELIVERY)
    @Transactional
    public void handleOrderOutForDelivery(OrderStatusEvent event) {
        log.info("Received OrderOutForDelivery event for order {}", event.orderId());
        orderRepository.findById(UUID.fromString(event.orderId())).ifPresent(order -> {
            if (order.getStatus() != Order.OrderStatus.DELIVERED && order.getStatus() != Order.OrderStatus.CANCELLED) {
                order.setStatus(Order.OrderStatus.OUT_FOR_DELIVERY);
                order.setDriverId(event.driverId());
                order.setDriverName(event.driverName());
                orderRepository.save(order);
            }
        });
    }

    @RabbitListener(queues = AppConfig.QUEUE_ORDER_DELIVERED)
    @Transactional
    public void handleOrderDelivered(OrderStatusEvent event) {
        log.info("Received OrderDeliveredEvent for order {}", event.orderId());
        orderRepository.findById(UUID.fromString(event.orderId())).ifPresent(order -> {
            order.setStatus(Order.OrderStatus.DELIVERED);
            if (event.driverId() != null) {
                order.setDriverId(event.driverId());
            }
            if (event.driverName() != null) {
                order.setDriverName(event.driverName());
            }
            order.setDeliveredAt(event.deliveredAt() != null ? Instant.parse(event.deliveredAt()) : Instant.now());
            orderRepository.save(order);
        });
    }
}
