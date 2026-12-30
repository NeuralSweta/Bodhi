/**
 * Pure presentation & validation helpers for Phase 2 static graph intelligence UI.
 * Keeps data-shape normalization testable without adding a DOM test framework.
 */

export function extractApiErrorMessage(error, fallback = 'Request failed.') {
  return (
    error?.response?.data?.error?.message ||
    error?.response?.data?.message ||
    error?.friendlyMessage ||
    error?.message ||
    fallback
  );
}

export function normalizeGraphNodes(graphResponse) {
  const nodes = Array.isArray(graphResponse?.nodes) ? graphResponse.nodes : [];
  return nodes
    .filter((node) => node && !node.isExternal && node.path)
    .map((node) => node.path)
    .sort((a, b) => a.localeCompare(b));
}

export function validateImpactInput(targetPath) {
  const trimmed = String(targetPath || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Select or enter a repository file path to analyze.' };
  }
  return { valid: true, targetPath: trimmed };
}

export function validateDiffVersions(baseVersion, targetVersion) {
  const base = Number(baseVersion);
  const target = Number(targetVersion);
  if (!Number.isInteger(base) || base < 1 || !Number.isInteger(target) || target < 1) {
    return { valid: false, error: 'Both base and target snapshot versions must be positive integers.' };
  }
  return { valid: true, baseVersion: base, targetVersion: target };
}

export function summarizeCycleReport(report) {
  if (!report) return null;
  const cycles = Array.isArray(report.cycles) ? report.cycles : [];
  return {
    hasCycles: Boolean(report.hasCycles) && cycles.length > 0,
    cycleCount: report.cycleCount ?? cycles.length,
    affectedNodeCount: report.affectedNodeCount ?? 0,
    cycles,
  };
}

export function summarizeImpactReport(report) {
  if (!report) return null;
  const direct = Array.isArray(report.directDependents) ? report.directDependents : [];
  const transitive = Array.isArray(report.transitiveDependents) ? report.transitiveDependents : [];
  return {
    found: Boolean(report.found),
    target: report.target || '',
    targetLayer: report.targetLayer || null,
    analysisType: report.analysisType || 'static_potential_impact',
    disclaimer: report.disclaimer || 'Static potential impact derived from extracted source relationships — not confirmed runtime breakage.',
    directDependents: direct,
    transitiveDependents: transitive,
    affectedByLayer: report.affectedByLayer || { route: [], controller: [], service: [], model: [], middleware: [], module: [] },
    truncated: Boolean(report.truncated),
    totalAffectedCount: report.totalAffectedCount ?? direct.length + transitive.length,
    summary: report.summary || {
      directCount: direct.length,
      transitiveCount: transitive.length,
      totalAffectedCount: report.totalAffectedCount ?? direct.length + transitive.length,
      affectedRouteCount: 0,
      affectedControllerCount: 0,
      affectedServiceCount: 0,
      affectedModelCount: 0,
      truncated: Boolean(report.truncated),
    },
  };
}

export function summarizeDiffReport(report) {
  if (!report) return null;
  const addedNodes = Array.isArray(report.addedNodes) ? report.addedNodes : [];
  const removedNodes = Array.isArray(report.removedNodes) ? report.removedNodes : [];
  const addedEdges = Array.isArray(report.addedEdges) ? report.addedEdges : [];
  const removedEdges = Array.isArray(report.removedEdges) ? report.removedEdges : [];
  const changedRelationships = Array.isArray(report.changedRelationships) ? report.changedRelationships : [];
  return {
    baseVersion: report.baseVersion,
    targetVersion: report.targetVersion,
    hasChanges: Boolean(report.hasChanges),
    addedNodes,
    removedNodes,
    addedEdges,
    removedEdges,
    changedRelationships,
    changeImpact: report.changeImpact || {
      affectedNodes: [],
      affectedByLayer: { route: [], controller: [], service: [], model: [], middleware: [], module: [] },
      explanations: [],
    },
    summary: report.summary || {
      addedNodeCount: addedNodes.length,
      removedNodeCount: removedNodes.length,
      addedEdgeCount: addedEdges.length,
      removedEdgeCount: removedEdges.length,
      changedRelationshipCount: changedRelationships.length,
    },
  };
}

export function summarizeFlowReport(report) {
  if (!report) return null;
  const flows = Array.isArray(report.flows) ? report.flows : [];
  const routes = Array.isArray(report.routes) ? report.routes : [];
  return {
    analysisType: report.analysisType || 'static_potential_flow',
    disclaimer: report.disclaimer || 'Static analysis — potential request flow, not runtime tracing.',
    indexVersion: report.indexVersion ?? null,
    summary: report.summary || {
      totalRoutes: flows.length,
      completeToModel: flows.filter((f) => f.status === 'complete_to_model').length,
      partialToService: flows.filter((f) => f.status === 'partial_to_service').length,
      partialToController: flows.filter((f) => f.status === 'partial_to_controller').length,
      unresolvedHandlers: flows.filter((f) => f.status === 'unresolved_handler').length,
      ambiguousHandlers: flows.filter((f) => f.status === 'ambiguous_handler').length,
      inlineHandlers: flows.filter((f) => f.status === 'inline_handler').length,
    },
    routes,
    flows,
  };
}

export function validateDiffInput(diffText) {
  const raw = String(diffText || '');
  if (!raw.trim()) {
    return { valid: false, error: 'Paste a unified Git diff (starting with "diff --git" or "--- ") to analyze.' };
  }
  if (!raw.includes('diff --git ') && !raw.includes('--- ')) {
    return { valid: false, error: 'Input does not look like a unified Git diff.' };
  }
  return { valid: true, diff: raw };
}

export function summarizeChangeReviewReport(report) {
  if (!report) return null;
  const changedFiles = Array.isArray(report.changedFiles) ? report.changedFiles : [];
  const testRecommendations = Array.isArray(report.testRecommendations) ? report.testRecommendations : [];
  const architecturalRisks = Array.isArray(report.architecturalRisks) ? report.architecturalRisks : [];
  const limitations = Array.isArray(report.limitations) ? report.limitations : [];
  return {
    analysisType: report.analysisType || 'static_change_review',
    aiAssisted: Boolean(report.aiAssisted),
    indexVersion: report.indexVersion ?? null,
    disclaimer: report.disclaimer || 'Static change review derived from the provided Git diff and repository snapshot — not runtime execution.',
    summary: report.summary || {
      changedFileCount: changedFiles.length,
      addedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      renamedCount: 0,
      impactedFileCount: 0,
      affectedRouteCount: 0,
      affectedControllerCount: 0,
      affectedServiceCount: 0,
      affectedModelCount: 0,
      relevantTestCount: testRecommendations.length,
      overallRiskLevel: 'low',
    },
    changedFiles,
    potentialImpact: report.potentialImpact || { affectedFiles: [], affectedByLayer: {} },
    testRecommendations,
    architecturalRisks,
    limitations,
  };
}

export function summarizeHealthReport(report) {
  if (!report) return null;
  const findings = Array.isArray(report.findings) ? report.findings : [];
  const hotspots = Array.isArray(report.hotspots) ? report.hotspots : [];
  const recommendations = Array.isArray(report.recommendations) ? report.recommendations : [];
  return {
    analysisType: report.analysisType || 'static_architectural_health',
    indexVersion: report.indexVersion ?? null,
    scoreProvided: Boolean(report.scoreProvided),
    disclaimer: report.disclaimer || 'Static architectural health analysis — heuristic warnings indicate areas for human review.',
    metrics: report.metrics || {},
    severityDistribution: report.severityDistribution || { high: 0, medium: 0, low: 0, info: 0 },
    findings,
    hotspots,
    recommendations,
    limitations: Array.isArray(report.limitations) ? report.limitations : [],
  };
}
