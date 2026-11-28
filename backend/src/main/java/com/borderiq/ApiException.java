package com.borderiq;

/** Throw this anywhere to send a clean JSON error: {"error": "..."} with the given HTTP status. */
public class ApiException extends RuntimeException {
    public final int status;

    public ApiException(int status, String message) {
        super(message);
        this.status = status;
    }
}
