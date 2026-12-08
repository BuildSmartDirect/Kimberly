export class UnauthenticatedError extends Error {
  constructor(message = "Sign-in required") {
    super(message);
    this.name = "UnauthenticatedError";
  }
}

export class ForbiddenError extends Error {
  constructor(message = "Not permitted") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class MfaRequiredError extends Error {
  constructor(message = "Multi-factor authentication required") {
    super(message);
    this.name = "MfaRequiredError";
  }
}
