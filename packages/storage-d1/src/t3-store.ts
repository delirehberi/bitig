import type {
  AgentRun,
  AgentRunState,
  T3ModelSelection,
  T3RunUsageReadout,
  UpsertProjectRunSettingsInput,
  UpsertT3IdeasWorkspaceInput,
} from "@bitig/core";
import { D1ApprovalGateStore } from "./approval-gate-store";
import { D1ProviderFailoverStore } from "./provider-failover-store";
import { D1RunControlStore } from "./run-control-store";
import { D1RunMilestoneStore } from "./run-milestone-store";
import { T3RequestStore } from "./t3-request-store";
import {
  type AddAgentRunChildInput,
  AgentRunChildStore,
  type ClaimAgentRunChildInput,
  type UpdateAgentRunChildInput,
} from "./t3/agent-run-children";
import { type AgentRunFailoverPatch, AgentRunFailoverStore } from "./t3/agent-run-failover";
import { AgentRunGitStore, type UpdateAgentRunGitMetadataArgs } from "./t3/agent-run-git";
import { AgentRunStore, type SaveAgentRunInput, type UpdateAgentRunStateInput } from "./t3/agent-runs";
import { AiRouterSettingsStore, type SaveOrgAiRouterSettingsInput } from "./t3/ai-router-settings";
import {
  type SaveT3ConnectionInput,
  type SaveT3OauthStateInput,
  T3ConnectionStore,
  type UpdateT3ConnectionInput,
} from "./t3/connections";
import { D1OrgRoleStore } from "./org-role-store";
import { D1TaskHandoffStore } from "./task-handoff-store";
import { D1RunOutcomeStore } from "./run-outcome-store";
import { type SaveDecisionNoteInput, T3PlanningStore } from "./t3/planning";
import { type SaveT3ProjectMappingInput, T3ProjectMappingStore } from "./t3/project-mappings";
import { ProjectRunSettingsStore } from "./t3/project-run-settings";
import {
  ProjectThreadStore,
  type SaveProjectT3ThreadInput,
  type UpdateProjectT3ThreadPatch,
  type UpdateProjectThreadModelInput,
  type UpdateProjectThreadStateInput,
} from "./t3/project-threads";
import { type DeleteRunLevelOptions, RunLevelDeleteStore } from "./t3/run-level-delete";
import { RunLevelModelStore, type SetRunLevelModelInput } from "./t3/run-level-models";
import { RunLevelReferenceStore } from "./t3/run-level-references";
import { RunLevelSaveStore, type SaveRunLevelsInput } from "./t3/run-level-save";
import { RunLevelSeedStore } from "./t3/run-level-seed";
import { type ListRunLevelsOptions, RunLevelStore, type UpsertRunLevelInput } from "./t3/run-levels";
import { T3StoreScope } from "./t3/scope";
import { type SaveTaskRunProfileInput, TaskRunProfileStore } from "./t3/task-run-profiles";

export type { SaveT3ConnectionInput, UpdateT3ConnectionInput, SaveT3OauthStateInput } from "./t3/connections";
export type { AgentRunFailoverPatch } from "./t3/agent-run-failover";
export type { SaveAgentRunInput } from "./t3/agent-runs";
export type { SaveProjectT3ThreadInput, UpdateProjectT3ThreadPatch } from "./t3/project-threads";
export type { UpsertRunLevelInput } from "./t3/run-levels";
export type { SetRunLevelModelInput } from "./t3/run-level-models";
export type { SaveRunLevelsInput } from "./t3/run-level-save";
export type { SaveOrgAiRouterSettingsInput } from "./t3/ai-router-settings";
export type { SaveTaskRunProfileInput, StoredTaskRunProfile } from "./t3/task-run-profiles";
export type { AddAgentRunChildInput, UpdateAgentRunChildInput } from "./t3/agent-run-children";

/**
 * Worker-only D1 store for T3 OAuth connections, PKCE states, project mappings,
 * and `agent_runs`. Kept separate from `StorageProvider` so local, API, and
 * Markdown storage adapters remain untouched. Each method delegates to the sub-store method of the same name in `./t3`.
 */
export class T3D1Store {
  readonly requests: T3RequestStore;
  readonly milestones: D1RunMilestoneStore;
  readonly controls: D1RunControlStore;
  readonly approvalGates: D1ApprovalGateStore;
  /** Provider health, model levels and failover order for the same organisation. */
  readonly providerFailover: D1ProviderFailoverStore;
  /** Role templates and this organisation's role overrides (#BIT-231). */
  readonly orgRoles: D1OrgRoleStore;
  readonly handoffs: D1TaskHandoffStore;
  /** Per-run outcomes for the organisation metrics (#BIT-241). */
  readonly runOutcomes: D1RunOutcomeStore;
  readonly orgId: string;
  private readonly connections: T3ConnectionStore;
  private readonly mappings: T3ProjectMappingStore;
  private readonly runs: AgentRunStore;
  private readonly runGit: AgentRunGitStore;
  private readonly runFailover: AgentRunFailoverStore;
  private readonly threads: ProjectThreadStore;
  private readonly planning: T3PlanningStore;
  private readonly runLevels: RunLevelStore;
  private readonly runLevelModels: RunLevelModelStore;
  private readonly runLevelDelete: RunLevelDeleteStore;
  private readonly runLevelSave: RunLevelSaveStore;
  private readonly routerSettings: AiRouterSettingsStore;
  private readonly taskProfiles: TaskRunProfileStore;
  private readonly projectSettings: ProjectRunSettingsStore;
  private readonly runChildren: AgentRunChildStore;

  constructor(d1: D1Database, orgId?: string) {
    const scope = new T3StoreScope(d1, orgId);
    const seed = new RunLevelSeedStore(scope);
    const references = new RunLevelReferenceStore(scope);
    this.requests = new T3RequestStore(d1, scope.orgId);
    this.milestones = new D1RunMilestoneStore(d1);
    this.controls = new D1RunControlStore(d1);
    this.approvalGates = new D1ApprovalGateStore(d1);
    this.providerFailover = new D1ProviderFailoverStore(d1, scope.orgId);
    this.orgRoles = new D1OrgRoleStore(d1, scope.orgId);
    this.handoffs = new D1TaskHandoffStore(d1, scope.orgId);
    this.runOutcomes = new D1RunOutcomeStore(d1, scope.orgId);
    this.orgId = scope.orgId;
    this.connections = new T3ConnectionStore(scope);
    this.runs = new AgentRunStore(scope, this.connections);
    this.runGit = new AgentRunGitStore(scope);
    this.runFailover = new AgentRunFailoverStore(scope);
    this.threads = new ProjectThreadStore(scope, this.connections);
    this.mappings = new T3ProjectMappingStore(scope, this.connections, this.runs, this.threads);
    this.planning = new T3PlanningStore(scope, this.connections);
    this.runLevelModels = new RunLevelModelStore(scope, this.connections, seed);
    this.runLevels = new RunLevelStore(scope, seed, this.runLevelModels);
    this.runLevelDelete = new RunLevelDeleteStore(scope, seed, references);
    this.runLevelSave = new RunLevelSaveStore(scope, this.runLevels, this.runLevelModels, references);
    this.routerSettings = new AiRouterSettingsStore(scope);
    this.taskProfiles = new TaskRunProfileStore(scope);
    this.projectSettings = new ProjectRunSettingsStore(scope, seed);
    this.runChildren = new AgentRunChildStore(scope);
  }

  listConnections() {
    return this.connections.listConnections();
  }

  getConnection(hostId?: string) {
    return this.connections.getConnection(hostId);
  }

  saveConnection(input: SaveT3ConnectionInput) {
    return this.connections.saveConnection(input);
  }

  updateConnection(hostId: string, patch: UpdateT3ConnectionInput) {
    return this.connections.updateConnection(hostId, patch);
  }

  deleteConnection(hostId?: string) {
    return this.connections.deleteConnection(hostId);
  }

  saveOauthState(input: SaveT3OauthStateInput) {
    return this.connections.saveOauthState(input);
  }

  consumeOauthState(state: string, now?: number) {
    return this.connections.consumeOauthState(state, now);
  }

  assertProjectIdle(projectId: string) {
    return this.mappings.assertProjectIdle(projectId);
  }

  listProjectMappings() {
    return this.mappings.listProjectMappings();
  }

  getProjectMapping(projectId: string) {
    return this.mappings.getProjectMapping(projectId);
  }

  upsertProjectMapping(input: SaveT3ProjectMappingInput) {
    return this.mappings.upsertProjectMapping(input);
  }

  deleteProjectMapping(projectId: string) {
    return this.mappings.deleteProjectMapping(projectId);
  }

  listAgentRuns() {
    return this.runs.listAgentRuns();
  }

  getAgentRunByTaskId(taskId: string) {
    return this.runs.getAgentRunByTaskId(taskId);
  }

  saveAgentRun(input: SaveAgentRunInput) {
    return this.runs.saveAgentRun(input);
  }

  updateAgentRunUsage(run: Pick<AgentRun, "taskId" | "id" | "threadId">, usage: T3RunUsageReadout, now?: number) {
    return this.runs.updateAgentRunUsage(run, usage, now);
  }

  updateAgentRunState(taskId: string, patch: UpdateAgentRunStateInput) {
    return this.runs.updateAgentRunState(taskId, patch);
  }

  setAgentRunWaitingFor(taskId: string, patch: { childTaskId: string; now?: number }) {
    return this.runs.setAgentRunWaitingFor(taskId, patch);
  }

  listAgentRunsWaitingFor(childTaskId: string) {
    return this.runs.listAgentRunsWaitingFor(childTaskId);
  }

  claimAgentRunWaitingFor(taskId: string, childTaskId: string, patch: { state: AgentRunState; now?: number }) {
    return this.runs.claimAgentRunWaitingFor(taskId, childTaskId, patch);
  }

  updateAgentRunModel(taskId: string, patch: { selection: T3ModelSelection; now?: number }) {
    return this.runs.updateAgentRunModel(taskId, patch);
  }

  /** Compare run and thread identity in SQL so a stale report cannot update a replacement run. */
  updateAgentRunGitMetadata(...args: UpdateAgentRunGitMetadataArgs) {
    const [taskId, runId, threadId, metadata, now] = args;
    return this.runGit.updateAgentRunGitMetadata(taskId, { runId, threadId, metadata, now });
  }

  claimAgentRunFailover(observed: AgentRun, patch: AgentRunFailoverPatch, now?: number) {
    return this.runFailover.claimAgentRunFailover(observed, patch, now);
  }

  listProjectThreads(projectId?: string | null, options?: { readonly includeArchived?: boolean | undefined }) {
    return this.threads.listProjectThreads(projectId, options);
  }

  getProjectThread(projectId: string | null, threadId: string, hostId?: string) {
    return this.threads.getProjectThread(projectId, threadId, hostId);
  }

  assignThreadProject(id: string, projectId: string, now: number) {
    return this.threads.assignThreadProject(id, projectId, now);
  }

  deleteProjectThread(projectId: string | null, threadId: string, hostId?: string) {
    return this.threads.deleteProjectThread(projectId, threadId, hostId);
  }

  saveProjectThread(input: SaveProjectT3ThreadInput) {
    return this.threads.saveProjectThread(input);
  }

  updateProjectThread(projectId: string | null, threadId: string, patch: UpdateProjectT3ThreadPatch) {
    return this.threads.updateProjectThread(projectId, threadId, patch);
  }

  updateProjectThreadState(projectId: string | null, threadId: string, patch: UpdateProjectThreadStateInput) {
    return this.threads.updateProjectThreadState(projectId, threadId, patch);
  }

  updateProjectThreadModel(projectId: string | null, threadId: string, patch: UpdateProjectThreadModelInput) {
    return this.threads.updateProjectThreadModel(projectId, threadId, patch);
  }

  getIdeasWorkspace() {
    return this.planning.getIdeasWorkspace();
  }

  saveIdeasWorkspace(input: UpsertT3IdeasWorkspaceInput, now?: number) {
    return this.planning.saveIdeasWorkspace(input, now);
  }

  deleteIdeasWorkspace() {
    return this.planning.deleteIdeasWorkspace();
  }

  saveDecisionNote(input: SaveDecisionNoteInput) {
    return this.planning.saveDecisionNote(input);
  }

  listDecisionNotes(projectId: string, limit: number) {
    return this.planning.listDecisionNotes(projectId, limit);
  }

  listRunLevels(options?: ListRunLevelsOptions) {
    return this.runLevels.listRunLevels(options);
  }

  getRunLevel(key: string, options?: ListRunLevelsOptions) {
    return this.runLevels.getRunLevel(key, options);
  }

  upsertRunLevel(input: UpsertRunLevelInput) {
    return this.runLevels.upsertRunLevel(input);
  }

  listRunLevelModels() {
    return this.runLevelModels.listRunLevelModels();
  }

  setRunLevelModel(input: SetRunLevelModelInput) {
    return this.runLevelModels.setRunLevelModel(input);
  }

  deleteRunLevelModel(levelKey: string, hostId?: string | null) {
    return this.runLevelModels.deleteRunLevelModel(levelKey, hostId);
  }

  deleteRunLevel(key: string, options?: DeleteRunLevelOptions) {
    return this.runLevelDelete.deleteRunLevel(key, options);
  }

  saveRunLevels(input: SaveRunLevelsInput) {
    return this.runLevelSave.saveRunLevels(input);
  }

  getAiRouterSettingsRecord() {
    return this.routerSettings.getAiRouterSettingsRecord();
  }

  getAiRouterSettings() {
    return this.routerSettings.getAiRouterSettings();
  }

  saveAiRouterSettings(input: SaveOrgAiRouterSettingsInput) {
    return this.routerSettings.saveAiRouterSettings(input);
  }

  deleteAiRouterSettings() {
    return this.routerSettings.deleteAiRouterSettings();
  }

  getTaskRunProfile(taskId: string) {
    return this.taskProfiles.getTaskRunProfile(taskId);
  }

  listTaskRunProfiles(projectId?: string) {
    return this.taskProfiles.listTaskRunProfiles(projectId);
  }

  saveTaskRunProfile(input: SaveTaskRunProfileInput) {
    return this.taskProfiles.saveTaskRunProfile(input);
  }

  deleteTaskRunProfile(taskId: string) {
    return this.taskProfiles.deleteTaskRunProfile(taskId);
  }

  getProjectRunSettings(projectId: string) {
    return this.projectSettings.getProjectRunSettings(projectId);
  }

  upsertProjectRunSettings(projectId: string, input: UpsertProjectRunSettingsInput & { now?: number }) {
    return this.projectSettings.upsertProjectRunSettings(projectId, input);
  }

  deleteProjectRunSettings(projectId: string) {
    return this.projectSettings.deleteProjectRunSettings(projectId);
  }

  addAgentRunChild(input: AddAgentRunChildInput) {
    return this.runChildren.addAgentRunChild(input);
  }

  getAgentRunChild(parentTaskId: string, childTaskId: string) {
    return this.runChildren.getAgentRunChild(parentTaskId, childTaskId);
  }

  listAgentRunChildren(parentTaskId: string) {
    return this.runChildren.listAgentRunChildren(parentTaskId);
  }

  listAllAgentRunChildren() {
    return this.runChildren.listAllAgentRunChildren();
  }

  listAgentRunParentsForChild(childTaskId: string) {
    return this.runChildren.listAgentRunParentsForChild(childTaskId);
  }

  updateAgentRunChild(parentTaskId: string, childTaskId: string, patch: UpdateAgentRunChildInput) {
    return this.runChildren.updateAgentRunChild(parentTaskId, childTaskId, patch);
  }

  claimAgentRunChild(parentTaskId: string, childTaskId: string, patch: ClaimAgentRunChildInput) {
    return this.runChildren.claimAgentRunChild(parentTaskId, childTaskId, patch);
  }

  recordAgentRunChildMerge(parentTaskId: string, childTaskId: string, patch: { mergedSha: string; mergedAt?: number }) {
    return this.runChildren.recordAgentRunChildMerge(parentTaskId, childTaskId, patch);
  }

  removeAgentRunChild(parentTaskId: string, childTaskId: string) {
    return this.runChildren.removeAgentRunChild(parentTaskId, childTaskId);
  }

  clearAgentRunChildren(parentTaskId: string) {
    return this.runChildren.clearAgentRunChildren(parentTaskId);
  }
}
