package com.fooddelivery.order.controller;

import com.fooddelivery.order.dto.OrderDtos.CheckoutRequest;
import com.fooddelivery.order.model.Order;
import com.fooddelivery.order.repository.OrderRepository;
import com.fooddelivery.order.service.OrderOrchestratorService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/orders")
public class OrderController {

    private final OrderOrchestratorService orchestratorService;
    private final OrderRepository orderRepository;

    public OrderController(OrderOrchestratorService orchestratorService, OrderRepository orderRepository) {
        this.orchestratorService = orchestratorService;
        this.orderRepository = orderRepository;
    }

    @PostMapping("/checkout")
    public ResponseEntity<Order> checkout(
            @RequestHeader(value = "X-User-Id", required = false) String userIdHeader,
            @RequestHeader(value = "X-User-Email", required = false) String userEmailHeader,
            @Valid @RequestBody CheckoutRequest request
    ) {
        UUID userId = request.userId();
        if (userId == null && userIdHeader != null && !userIdHeader.isBlank()) {
            userId = UUID.fromString(userIdHeader);
        }
        if (userId == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "userId is required");
        }
        String email = (request.userEmail() != null && !request.userEmail().isBlank())
                ? request.userEmail()
                : userEmailHeader;

        Order order = orchestratorService.checkout(userId, email, request);
        return ResponseEntity.status(HttpStatus.CREATED).body(order);
    }

    @GetMapping("/{orderId}")
    public ResponseEntity<Order> getOrder(@PathVariable UUID orderId) {
        Order order = orderRepository.findById(orderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found"));
        return ResponseEntity.ok(order);
    }

    @GetMapping
    public ResponseEntity<List<Order>> listOrders(
            @RequestHeader(value = "X-User-Id", required = false) String userIdHeader,
            @RequestParam(value = "userId", required = false) UUID userIdParam
    ) {
        UUID userId = userIdParam != null ? userIdParam
                : (userIdHeader != null && !userIdHeader.isBlank() ? UUID.fromString(userIdHeader) : null);
        if (userId != null) {
            return ResponseEntity.ok(orderRepository.findByUserIdOrderByCreatedAtDesc(userId));
        }
        return ResponseEntity.ok(orderRepository.findAll());
    }
}
