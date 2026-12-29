export class PeopleAdminError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "INVALID_INPUT"
      | "CONFLICT"
      | "DEPENDENCIES"
      | "PROVIDER_IDENTITY_CONFLICT"
      | "PROVIDER_UNAVAILABLE",
    message: string,
    readonly personId?: string,
  ) {
    super(message);
  }
}
