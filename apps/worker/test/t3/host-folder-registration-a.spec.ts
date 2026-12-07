import { defaultIdGenerator } from "@bitig/core";
import type { OrganisationRole, T3ProjectMapping } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import { FOLDER, createHostFolderHelpers } from "./helpers/host-folder";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("host folder registration (BIT-148)", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  const { createProject, registerFolder, unregisterFolder, checkFolder, projectToolCalls, memberAuthHeader } =
    createHostFolderHelpers(
      (path, init) => request(path, init),
      () => mockState,
    );

  beforeEach(() => {
    mockState.remoteProjects = [];
  });

  it("registers an existing folder with an explicit workspaceRoot and links it", async () => {
    await connectT3Host();
    const project = await createProject("Acme", "ACM");

    const res = await registerFolder(project.id, { workspaceRoot: `${FOLDER}/` });
    expect(res.status).toBe(201);
    const body = await res.json<{ mapping: T3ProjectMapping; created: boolean }>();
    expect(body.created).toBe(true);
    expect(body.mapping).toMatchObject({ projectId: project.id, t3ProjectId: "t3-proj-1", t3ProjectTitle: "Acme" });

    const create = projectToolCalls().find((call) => call.name === "t3_project_create");
    // The trailing slash is normalised; createWorkspaceRootIfMissing is never sent.
    expect(create?.arguments).toEqual({ title: "Acme", workspaceRoot: FOLDER });
    expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toMatchObject({ t3ProjectId: "t3-proj-1" });
  });

  it("makes retries idempotent without registering the folder twice", async () => {
    await connectT3Host();
    const project = await createProject("Retry", "RTY");

    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
    const retry = await registerFolder(project.id, { workspaceRoot: FOLDER });
    expect(retry.status).toBe(200);
    expect((await retry.json<{ created: boolean }>()).created).toBe(false);

    expect(projectToolCalls().filter((call) => call.name === "t3_project_create")).toHaveLength(1);
    expect(mockState.remoteProjects).toHaveLength(1);
    const mappings = await new T3D1Store(env.DB).listProjectMappings();
    expect(mappings.filter((mapping) => mapping.t3ProjectId === "t3-proj-1")).toHaveLength(1);
  });

  it("links a folder T3 already registered but no Bitig project uses, e.g. after a failed save", async () => {
    await connectT3Host();
    const project = await createProject("Recovered", "REC");
    mockState.remoteProjects = [{ id: "t3-existing", title: "acme", workspaceRoot: FOLDER }];

    const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
    expect(res.status).toBe(200);
    const body = await res.json<{ mapping: T3ProjectMapping; created: boolean }>();
    expect(body).toMatchObject({ created: false, mapping: { t3ProjectId: "t3-existing" } });
    expect(projectToolCalls().some((call) => call.name === "t3_project_create")).toBe(false);
  });

  it("finds an existing registration beyond the first page of T3 projects", async () => {
    await connectT3Host();
    const project = await createProject("Paged", "PGD");
    mockState.remoteProjects = Array.from({ length: 150 }, (_, index) => ({
      id: `t3-${String(index)}`,
      title: `p${String(index)}`,
      workspaceRoot: `/var/www/p${String(index)}`,
    }));

    const res = await registerFolder(project.id, { workspaceRoot: "/var/www/p140" });
    expect(res.status).toBe(200);
    expect((await res.json<{ mapping: T3ProjectMapping }>()).mapping.t3ProjectId).toBe("t3-140");
    expect(projectToolCalls().filter((call) => call.name === "t3_project_list")).toHaveLength(2);
  });

  it("rejects a folder already linked to another Bitig project", async () => {
    await connectT3Host();
    const first = await createProject("First", "FST");
    const second = await createProject("Second", "SCD");
    expect((await registerFolder(first.id, { workspaceRoot: FOLDER })).status).toBe(201);

    const res = await registerFolder(second.id, { workspaceRoot: FOLDER });
    expect(res.status).toBe(409);
    const body = await res.json<{ error: string; message: string }>();
    expect(body.error).toBe("folder_mapped_to_other_project");
    expect(body.message).toContain('"First"');
    expect(await new T3D1Store(env.DB).getProjectMapping(second.id)).toBeUndefined();
  });

  it("rejects registering a second folder for an already linked project", async () => {
    await connectT3Host();
    const project = await createProject("Linked", "LNK");
    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);

    const res = await registerFolder(project.id, { workspaceRoot: "/var/www/other" });
    expect(res.status).toBe(409);
    expect((await res.json<{ error: string }>()).error).toBe("project_already_mapped");
    expect(projectToolCalls().filter((call) => call.name === "t3_project_create")).toHaveLength(1);
  });

  it("reports a missing folder with an actionable error and saves no mapping", async () => {
    await connectT3Host();
    const project = await createProject("Missing", "MSG");
    mockState.toolErrors = {
      t3_project_create: JSON.stringify({
        _tag: "OrchestratorMcpFailure",
        code: "invalid_request",
        message: "Workspace root /var/www/acme does not exist.",
      }),
    };

    const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
    expect(res.status).toBe(422);
    const body = await res.json<{ error: string; message: string }>();
    expect(body.error).toBe("t3_rejected");
    expect(body.message).toContain("does not exist");
    expect(body.message).toContain("Check that the folder exists on the host");
    expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeUndefined();
  });

  it("tells the owner to reconnect with full access when T3 denies project changes", async () => {
    await connectT3Host();
    const project = await createProject("Denied", "DND");
    mockState.toolErrors = {
      t3_project_create: JSON.stringify({
        _tag: "OrchestratorMcpFailure",
        code: "capability_denied",
        message:
          "Changing projects or environment settings needs a live full-access/default calling thread or a full-access client.",
      }),
    };

    const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
    expect(res.status).toBe(502);
    const body = await res.json<{ error: string; message: string }>();
    expect(body.error).toBe("t3_access_denied");
    expect(body.message).toContain("Reconnect the T3 host with full access");
  });

  it("reports an offline host and saves no mapping", async () => {
    await connectT3Host();
    const project = await createProject("Offline", "OFL");
    mockState.failMcpConnection = true;

    const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
    expect(res.status).toBe(503);
    const body = await res.json<{ error: string; message: string }>();
    expect(body.error).toBe("host_offline");
    expect(body.message).toContain("Check that T3 is running");
    expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeUndefined();
  });

  it("asks the owner to connect a host first when none is connected", async () => {
    const project = await createProject("No host", "NHS");
    const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("No T3 Code host is connected");
  });

  it.each([
    "www/acme",
    "../acme",
    "--upload-pack=touch /tmp/x",
    "/var/www/-rf",
    "/var/www/../etc",
    "/var/www/acme\nrm",
    "~",
    "/",
    "",
  ])("rejects the invalid path %j before calling T3", async (workspaceRoot) => {
    await connectT3Host();
    const project = await createProject("Invalid", "INV");

    const res = await registerFolder(project.id, { workspaceRoot });
    expect(res.status).toBe(400);
    expect((await res.json<{ error: string }>()).error).toBe("validation_error");
    expect((await checkFolder({ workspaceRoot })).status).toBe(400);
    expect(projectToolCalls()).toHaveLength(0);
  });

  it("rejects createWorkspaceRootIfMissing and other unknown fields", async () => {
    await connectT3Host();
    const project = await createProject("Strict", "STR");
    const res = await registerFolder(project.id, { workspaceRoot: FOLDER, createWorkspaceRootIfMissing: true });
    expect(res.status).toBe(400);
    expect(projectToolCalls()).toHaveLength(0);
  });

  it("returns 404 for an unknown Bitig project", async () => {
    await connectT3Host();
    const res = await registerFolder(defaultIdGenerator(), { workspaceRoot: FOLDER });
    expect(res.status).toBe(404);
    expect(projectToolCalls()).toHaveLength(0);
  });

  it.each<OrganisationRole>(["editor", "viewer"])("refuses %s callers on every host folder route", async (role) => {
    await connectT3Host();
    const project = await createProject("Owner only", "OWN");
    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
    const callsBefore = projectToolCalls().length;
    const Authorization = await memberAuthHeader(role);

    expect((await registerFolder(project.id, { workspaceRoot: "/var/www/b" }, { Authorization })).status).toBe(403);
    expect((await unregisterFolder(project.id, "", { Authorization })).status).toBe(403);
    expect((await checkFolder({ workspaceRoot: FOLDER }, { Authorization })).status).toBe(403);
    expect(projectToolCalls()).toHaveLength(callsBefore);
    expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeDefined();
  });
});
