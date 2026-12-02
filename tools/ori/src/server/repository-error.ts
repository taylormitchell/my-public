/**
 * Kept in a tiny module so directory metadata parsing can report the same
 * repository-level error without creating a repository import cycle.
 */
export class OriRepositoryError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}
