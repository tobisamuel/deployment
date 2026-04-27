export class AppError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly isOperational: boolean;
  override readonly cause?: unknown;

  constructor(
    code: string,
    message: string,
    status: number,
    isOperational = true,
    cause?: unknown,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.isOperational = isOperational;
    this.cause = cause;
  }
}

export const ERROR_CODES = {
  BAD_REQUEST: "BAD_REQUEST",
  CONFLICT: "CONFLICT",
  ILLEGAL_TRANSITION: "ILLEGAL_TRANSITION",
  INTERNAL: "INTERNAL",
  NOT_FOUND: "NOT_FOUND",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const badRequest = (message: string): AppError =>
  new AppError(ERROR_CODES.BAD_REQUEST, message, 400);

export const conflict = (message: string): AppError =>
  new AppError(ERROR_CODES.CONFLICT, message, 409);

export const notFound = (resource: string, id?: string): AppError => {
  const message = id ? `${resource} '${id}' not found` : `${resource} not found`;
  return new AppError(ERROR_CODES.NOT_FOUND, message, 404);
};

export const illegalTransition = (from: string, to: string): AppError =>
  new AppError(ERROR_CODES.ILLEGAL_TRANSITION, `illegal transition: ${from} → ${to}`, 500, false);
