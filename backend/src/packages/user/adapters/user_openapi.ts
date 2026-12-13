import {
  bearerSecurity,
  commonFailures,
  dateTime,
  invalidInput,
  object,
  successResponse,
  unauthorized,
  uuid,
} from "../../../infra/http/openapi.js";

export const userPaths = {
  "/api/v1/users/me": {
    get: {
      security: bearerSecurity,
      responses: {
        200: successResponse(
          object({
            id: uuid,
            email: {
              type: "string",
              format: "email",
              example: "person@example.invalid",
            },
            status: { type: "string", enum: ["active", "disabled"] },
            createdAt: dateTime,
          }),
        ),
        401: unauthorized,
        422: invalidInput,
        ...commonFailures,
      },
    },
  },
};
