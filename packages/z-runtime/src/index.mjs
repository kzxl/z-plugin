/**
 * Z Core Runtime
 * Lean coordination layer: EventBus, ServiceRegistry, CognitiveRouter, and orchestrateTask.
 */

export { EventBus } from './event-bus.mjs';
export { ServiceRegistry, defaultServiceRegistry, autoBootstrapCoreServices } from './service-registry.mjs';
export { CognitiveRouter, TokenBudgeter, AdaptiveTokenBudgeter, IntentClassifier, DAGPlanner, INTENT_CATEGORIES } from './cognitive-router.mjs';
export { orchestrateTask } from './orchestrator.mjs';
export {
  resolveHarnessDir,
  resolveSessionKey,
  workspaceKey,
  createEmptyState,
  loadHarnessState,
  saveHarnessState,
  resetHarnessState,
  normalizeTargetPath,
  recordEditEvent,
  recordTestEvent,
  appendHarnessTrace,
  readHarnessTrace,
  buildHandoverSummary,
  writeWorkspaceHandover,
  readWorkspaceHandover,
  clearWorkspaceHandover,
  matchAcceptance,
  mergeAcceptance,
  listHarnessSessions,
  emptyContract,
} from './harness-state.mjs';
export {
  anchorFile,
  readProposals,
  registerProposal,
  evaluateProposals,
  markDelivered,
  openProposals,
  describeProposalReminder,
} from './harness-proposals.mjs';
export { suggestAcceptance, describeAcceptance } from './harness-acceptance.mjs';
export { normalizeCursorEvent, renderHostDecision, resolveEventCwd, normalizeHostPath } from './harness-lifecycle.mjs';
export {
  TEST_COMMAND_REGEX,
  isTestCommand,
  parseTestOutcome,
  resolveStopGateMode,
  detectThrashLoop,
  evaluateStopGate,
} from './harness-gate.mjs';
export {
  checkHarvestAdvice,
  updateHarnessPost,
  runHarnessStop,
} from './harness-hook-runner.mjs';
export {
  parseWorkspaceExtensions,
  discoverDlcExtensions,
  loadDlcRules,
  loadDlcSynonyms,
  loadDlcConcepts,
  loadDlcGateChecks,
} from './dlc-loader.mjs';

import { EventBus } from './event-bus.mjs';
import { defaultServiceRegistry, autoBootstrapCoreServices } from './service-registry.mjs';
import { CognitiveRouter } from './cognitive-router.mjs';
import { orchestrateTask } from './orchestrator.mjs';

export class ZRuntime {
  constructor(options = {}) {
    this.eventBus = options.eventBus || new EventBus();
    this.services = options.serviceRegistry || defaultServiceRegistry;
    this.router = new CognitiveRouter({
      eventBus: this.eventBus,
      serviceRegistry: this.services,
      defaultBudget: options.defaultBudget || 10000
    });
  }

  getRouter() {
    return this.router;
  }

  route(prompt, context = {}) {
    return this.router.route(prompt, context);
  }

  async orchestrate(prompt, options = {}) {
    return orchestrateTask(prompt, {
      ...options,
      eventBus: this.eventBus,
      serviceRegistry: this.services,
      router: this.router
    });
  }

  async bootAll() {
    await autoBootstrapCoreServices(this.services);
  }

  async shutdownAll() {
    this.eventBus.clear();
    this.services.clear();
  }
}
