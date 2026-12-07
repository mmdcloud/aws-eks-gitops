package com.fooddelivery.payment.repository;

import com.fooddelivery.payment.model.LedgerEntry;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface LedgerEntryRepository extends JpaRepository<LedgerEntry, UUID> {
    List<LedgerEntry> findByPaymentIdOrderByCreatedAtAsc(UUID paymentId);
}
