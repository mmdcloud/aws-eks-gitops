package com.fooddelivery.order.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;

import java.util.function.Supplier;

@Component
public class RetryHelper {

    private static final Logger log = LoggerFactory.getLogger(RetryHelper.class);

    public <T> T executeWithRetry(String operationName, int maxAttempts, Supplier<T> action) {
        long backoffMs = 200L;
        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                return action.get();
            } catch (HttpClientErrorException clientEx) {
                throw clientEx;
            } catch (Exception ex) {
                if (attempt == maxAttempts) {
                    log.error("{} failed after {} attempts: {}", operationName, maxAttempts, ex.getMessage());
                    throw ex;
                }
                log.warn("{} attempt {}/{} failed ({}), retrying in {}ms",
                        operationName, attempt, maxAttempts, ex.getMessage(), backoffMs);
                try {
                    Thread.sleep(backoffMs);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new RuntimeException("Retry interrupted", ie);
                }
                backoffMs *= 2;
            }
        }
        throw new IllegalStateException("Unreachable");
    }
}
