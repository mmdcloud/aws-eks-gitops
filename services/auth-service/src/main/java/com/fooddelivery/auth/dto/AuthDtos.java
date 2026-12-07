package com.fooddelivery.auth.dto;

import com.fooddelivery.auth.model.User;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.util.UUID;

public class AuthDtos {

    public record RegisterRequest(
            @NotBlank @Email String email,
            @NotBlank @Size(min = 6) String password,
            @NotBlank String fullName,
            @NotBlank String phone,
            User.Role role
    ) {}

    public record LoginRequest(
            @NotBlank @Email String email,
            @NotBlank String password
    ) {}

    public record UserProfile(
            UUID id,
            String email,
            String fullName,
            String phone,
            User.Role role
    ) {
        public static UserProfile from(User user) {
            return new UserProfile(user.getId(), user.getEmail(), user.getFullName(), user.getPhone(), user.getRole());
        }
    }

    public record AuthResponse(
            String accessToken,
            String tokenType,
            UserProfile user
    ) {}

    public record TokenValidationResponse(
            boolean valid,
            UUID userId,
            String email,
            String role,
            String fullName
    ) {}
}
