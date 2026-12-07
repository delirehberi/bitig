import { ValidationError } from "../errors";

export function customValidationError(
  context: string,
  path: readonly PropertyKey[],
  message: string,
  input?: unknown,
): ValidationError {
  return new ValidationError(context, [{ code: "custom", path: [...path], message, input }]);
}
