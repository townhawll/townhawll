type FailureCode =
  "INVALID_KEY" | "INVALID_FILE" | "OBJECT_NOT_FOUND" | "OPERATION_FAILED";

export class StorageError extends Error {
  override name = "StorageError";
  readonly code: FailureCode;

  constructor(message: string, code: FailureCode, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

export class StorageValidationError extends StorageError {
  override name = "StorageValidationError";
}
