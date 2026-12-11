export class UnauthorizedError extends Error {
  constructor(message = "Missing or invalid bearer token") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class UnknownToolError extends Error {
  constructor(message = "Unknown tool") {
    super(message);
    this.name = "UnknownToolError";
  }
}

export class ApprovalRequiredError extends Error {
  constructor(message = "This tool requires a valid one-time approval ID") {
    super(message);
    this.name = "ApprovalRequiredError";
  }
}

export class ApprovalRejectedError extends Error {
  constructor(message = "Approval ID was not accepted by Kimberly") {
    super(message);
    this.name = "ApprovalRejectedError";
  }
}
