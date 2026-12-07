package com.fooddelivery.payment.controller;

import com.fooddelivery.payment.dto.PaymentDtos.ChargeRequest;
import com.fooddelivery.payment.dto.PaymentDtos.PaymentResponse;
import com.fooddelivery.payment.model.LedgerEntry;
import com.fooddelivery.payment.model.Payment;
import com.fooddelivery.payment.repository.LedgerEntryRepository;
import com.fooddelivery.payment.repository.PaymentRepository;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@RestController
@RequestMapping("/api/payments")
public class PaymentController {

    private final PaymentRepository paymentRepository;
    private final LedgerEntryRepository ledgerEntryRepository;

    public PaymentController(PaymentRepository paymentRepository, LedgerEntryRepository ledgerEntryRepository) {
        this.paymentRepository = paymentRepository;
        this.ledgerEntryRepository = ledgerEntryRepository;
    }

    @PostMapping("/charge")
    @Transactional
    public ResponseEntity<PaymentResponse> charge(@Valid @RequestBody ChargeRequest request) {
        Optional<Payment> existing = paymentRepository.findByIdempotencyKey(request.idempotencyKey());
        if (existing.isPresent()) {
            Payment payment = existing.get();
            HttpStatus status = payment.getStatus() == Payment.PaymentStatus.SUCCEEDED
                    ? HttpStatus.OK
                    : HttpStatus.PAYMENT_REQUIRED;
            return ResponseEntity.status(status).body(PaymentResponse.from(payment));
        }

        String method = request.paymentMethod() != null ? request.paymentMethod().toUpperCase() : "CARD";
        boolean shouldFail = "DECLINE".equals(method)
                || "FAIL".equals(method)
                || request.amount().compareTo(BigDecimal.ZERO) <= 0;

        Payment payment = new Payment();
        payment.setOrderId(request.orderId());
        payment.setUserId(request.userId());
        payment.setAmount(request.amount());
        payment.setCurrency(request.currency() != null ? request.currency() : "USD");
        payment.setIdempotencyKey(request.idempotencyKey());
        payment.setPaymentMethod(method);

        if (shouldFail) {
            payment.setStatus(Payment.PaymentStatus.FAILED);
            payment.setFailureReason("Payment declined or invalid amount");
            Payment saved = paymentRepository.save(payment);
            return ResponseEntity.status(HttpStatus.PAYMENT_REQUIRED).body(PaymentResponse.from(saved));
        }

        payment.setStatus(Payment.PaymentStatus.SUCCEEDED);
        Payment saved = paymentRepository.save(payment);

        LedgerEntry debit = new LedgerEntry();
        debit.setPaymentId(saved.getId());
        debit.setAccount("CUSTOMER:" + request.userId());
        debit.setEntryType(LedgerEntry.EntryType.DEBIT);
        debit.setAmount(request.amount());

        LedgerEntry credit = new LedgerEntry();
        credit.setPaymentId(saved.getId());
        credit.setAccount("PLATFORM_ESCROW");
        credit.setEntryType(LedgerEntry.EntryType.CREDIT);
        credit.setAmount(request.amount());

        ledgerEntryRepository.saveAll(List.of(debit, credit));

        return ResponseEntity.ok(PaymentResponse.from(saved));
    }

    @GetMapping("/order/{orderId}")
    public ResponseEntity<PaymentResponse> getByOrderId(@PathVariable UUID orderId) {
        Payment payment = paymentRepository.findByOrderId(orderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Payment not found"));
        return ResponseEntity.ok(PaymentResponse.from(payment));
    }

    @GetMapping("/{paymentId}/ledger")
    public ResponseEntity<List<LedgerEntry>> getLedger(@PathVariable UUID paymentId) {
        return ResponseEntity.ok(ledgerEntryRepository.findByPaymentIdOrderByCreatedAtAsc(paymentId));
    }
}
