/** Feedback form management, outside the `StorageProvider` contract. */
import {
  CreateFeedbackFormInputSchema,
  IdSchema,
  UpdateFeedbackFormInputSchema,
  parseOrThrow,
  throwIfAborted,
  type OperationOptions,
  type UpdateFeedbackFormInput,
} from "@bitig/core";
import {
  HTTP_CREATED,
  HTTP_NO_CONTENT,
  HTTP_OK,
  assertResponse,
  jsonBody,
  parseJsonResponse,
  type ApiClient,
  type ResponseExpectation,
} from "./http";
import type { CreateFeedbackFormBody, FeedbackFormSummary } from "./types";

const formPath = (id: string): string => `/api/feedback-forms/${encodeURIComponent(id)}`;
const projectFormsPath = (projectId: string): string =>
  `/api/projects/${encodeURIComponent(projectId)}/feedback-forms`;

function expectation(action: string, id: string, status: number): ResponseExpectation {
  return { failure: `Failed to ${action} ${id}`, notFound: ["feedback_form", id], invalid: action, status };
}

export async function listFeedbackForms(
  client: ApiClient,
  projectId: string,
  opts?: OperationOptions,
): Promise<FeedbackFormSummary[]> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, projectId, "listFeedbackForms projectId");
  const res = await client.request(projectFormsPath(validId), { method: "GET" }, opts);
  await assertResponse(res, expectation("list feedback forms", validId, HTTP_OK));
  return parseJsonResponse<FeedbackFormSummary[]>(res);
}

export async function createFeedbackForm(
  client: ApiClient,
  { projectId, input }: { projectId: string; input: CreateFeedbackFormBody },
  opts?: OperationOptions,
): Promise<FeedbackFormSummary> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, projectId, "createFeedbackForm projectId");
  const validated = parseOrThrow(
    CreateFeedbackFormInputSchema.omit({ projectId: true, orgId: true }),
    input,
    "createFeedbackForm",
  );
  const res = await client.request(projectFormsPath(validId), jsonBody("POST", validated), opts);
  await assertResponse(res, expectation("create feedback form", validId, HTTP_CREATED));
  return parseJsonResponse<FeedbackFormSummary>(res);
}

export async function updateFeedbackForm(
  client: ApiClient,
  { formId, patch }: { formId: string; patch: UpdateFeedbackFormInput },
  opts?: OperationOptions,
): Promise<FeedbackFormSummary> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, formId, "updateFeedbackForm id");
  const validated = parseOrThrow(UpdateFeedbackFormInputSchema, patch, "updateFeedbackForm");
  const res = await client.request(formPath(validId), jsonBody("PATCH", validated), opts);
  await assertResponse(res, expectation("update feedback form", validId, HTTP_OK));
  return parseJsonResponse<FeedbackFormSummary>(res);
}

export async function deleteFeedbackForm(client: ApiClient, formId: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, formId, "deleteFeedbackForm id");
  const res = await client.request(formPath(validId), { method: "DELETE" }, opts);
  await assertResponse(res, expectation("delete feedback form", validId, HTTP_NO_CONTENT));
}

export async function rotateFeedbackFormPublicId(
  client: ApiClient,
  formId: string,
  opts?: OperationOptions,
): Promise<FeedbackFormSummary> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, formId, "rotateFeedbackFormPublicId id");
  const res = await client.request(`${formPath(validId)}/rotate`, { method: "POST" }, opts);
  await assertResponse(res, expectation("rotate feedback form link", validId, HTTP_OK));
  return parseJsonResponse<FeedbackFormSummary>(res);
}
