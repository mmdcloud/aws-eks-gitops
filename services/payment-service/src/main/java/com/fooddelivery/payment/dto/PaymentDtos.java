package com.fooddelivery.payment.dto;

import com.fooddelivery.payment.model.Payment;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public class PaymentDtos {

    public record ChargeRequest(
            @NotNull UUID orderId,
            @NotNull UUID userId,
            @NotNull BigDecimal amount,
            String currency,
            @NotBlank String idempotencyKey,
            String paymentMethod
    ) {}

    public record PaymentResponse(
            UUID paymentId,
            UUID orderId,
            UUID userId,
            BigDecimal amount,
            String currency,
            String idempotencyKey,
            Payment.PaymentStatus status,
            String failureReason,
            Instant createdAt
    ) {
        public static PaymentResponse from(Payment p) {
            return new PaymentResponse(
                    p.getId(),
                    p.getOrderId(),
                    p.getUserId(),
                    p.getAmount(),
                    p.getCurrency(),
                    p.getIdempotencyKey(),
                    p.getStatus(),
                    p.getFailureReason(),
                    p.getCreatedAt()
            );
        }
    }
}
