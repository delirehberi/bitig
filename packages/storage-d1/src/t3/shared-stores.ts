import { D1ApprovalGateStore } from "../approval-gate-store";
import { D1OrgRoleStore } from "../org-role-store";
import { D1ProviderFailoverStore } from "../provider-failover-store";
import { D1RunControlStore } from "../run-control-store";
import { D1RunMilestoneStore } from "../run-milestone-store";
import { D1RunOutcomeStore } from "../run-outcome-store";
import { T3RequestStore } from "../t3-request-store";
import { D1TaskHandoffStore } from "../task-handoff-store";
import { AgentRunEndReasonStore } from "./agent-run-end-reason";

/** The stores `T3D1Store` exposes as they are, instead of delegating method by method. */
export class T3SharedStores {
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
  /** Why runs ended or went quiet (#BIT-459). */
  readonly endReasons: AgentRunEndReasonStore;
  readonly orgId: string;

  constructor(d1: D1Database, orgId: string) {
    this.requests = new T3RequestStore(d1, orgId);
    this.milestones = new D1RunMilestoneStore(d1);
    this.controls = new D1RunControlStore(d1);
    this.approvalGates = new D1ApprovalGateStore(d1);
    this.providerFailover = new D1ProviderFailoverStore(d1, orgId);
    this.orgRoles = new D1OrgRoleStore(d1, orgId);
    this.handoffs = new D1TaskHandoffStore(d1, orgId);
    this.runOutcomes = new D1RunOutcomeStore(d1, orgId);
    this.endReasons = new AgentRunEndReasonStore(d1);
    this.orgId = orgId;
  }
}
