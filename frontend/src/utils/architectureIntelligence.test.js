import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractApiErrorMessage,
  normalizeGraphNodes,
  summarizeChangeReviewReport,
  summarizeCycleReport,
  summarizeDiffReport,
  summarizeFlowReport,
  summarizeHealthReport,
  summarizeImpactReport,
  validateDiffInput,
  validateDiffVersions,
  validateImpactInput,
} from './architectureIntelligence.js';

describe('architectureIntelligence frontend helpers', () => {
  it('extracts structured backend API error messages with fallback', () => {
    assert.equal(
      extractApiErrorMessage({ response: { data: { error: { message: 'Snapshot indexVersion 99 not found' } } } }),
      'Snapshot indexVersion 99 not found'
    );
    assert.equal(extractApiErrorMessage({}, 'Fallback error'), 'Fallback error');
  });

  it('normalizes internal graph nodes and excludes external packages in sorted order', () => {
    const result = normalizeGraphNodes({
      nodes: [
        { id: 'react', path: 'react', isExternal: true },
        { id: 'src/b.js', path: 'src/b.js', isExternal: false },
        { id: 'src/a.js', path: 'src/a.js', isExternal: false },
      ],
    });
    assert.deepEqual(result, ['src/a.js', 'src/b.js']);
    assert.deepEqual(normalizeGraphNodes(null), []);
  });

  it('validates impact target path and snapshot diff versions', () => {
    assert.equal(validateImpactInput('   ').valid, false);
    assert.deepEqual(validateImpactInput(' lib/index.js '), { valid: true, targetPath: 'lib/index.js' });

    assert.equal(validateDiffVersions('0', '1').valid, false);
    assert.equal(validateDiffVersions('1', 'abc').valid, false);
    assert.deepEqual(validateDiffVersions('1', '2'), { valid: true, baseVersion: 1, targetVersion: 2 });
  });

  it('summarizes cycle, impact, and diff reports accurately', () => {
    const cycles = summarizeCycleReport({ hasCycles: true, cycleCount: 1, affectedNodeCount: 2, cycles: [{ members: ['a.js', 'b.js'] }] });
    assert.equal(cycles.hasCycles, true);
    assert.equal(cycles.cycleCount, 1);
    assert.equal(cycles.affectedNodeCount, 2);

    const noCycles = summarizeCycleReport({ hasCycles: false, cycleCount: 0, affectedNodeCount: 0, cycles: [] });
    assert.equal(noCycles.hasCycles, false);

    const missingImpact = summarizeImpactReport({ found: false, target: 'missing.js' });
    assert.equal(missingImpact.found, false);
    assert.equal(missingImpact.totalAffectedCount, 0);

    const impact = summarizeImpactReport({
      found: true,
      target: 'src/core.js',
      directDependents: [{ path: 'src/a.js', depth: 1 }],
      transitiveDependents: [{ path: 'src/b.js', depth: 2 }],
    });
    assert.equal(impact.totalAffectedCount, 2);
    assert.equal(impact.analysisType, 'static_potential_impact');

    const diff = summarizeDiffReport({
      baseVersion: 1,
      targetVersion: 2,
      hasChanges: true,
      addedNodes: ['src/new.js'],
      removedNodes: [],
      addedEdges: [],
      removedEdges: [],
      changedRelationships: [],
    });
    assert.equal(diff.hasChanges, true);
    assert.equal(diff.summary.addedNodeCount, 1);

    const flows = summarizeFlowReport({
      indexVersion: 2,
      routes: [{ id: 'r1', method: 'GET', routePath: '/health' }],
      flows: [{ id: 'r1', status: 'partial_to_controller', nodes: [], edges: [] }],
    });
    assert.equal(flows.analysisType, 'static_potential_flow');
    assert.equal(flows.summary.totalRoutes, 1);
    assert.equal(flows.summary.partialToController, 1);

    assert.equal(validateDiffInput('').valid, false);
    assert.equal(validateDiffInput('hello world').valid, false);
    assert.equal(validateDiffInput('diff --git a/a.js b/a.js').valid, true);

    const review = summarizeChangeReviewReport({
      indexVersion: 3,
      changedFiles: [{ path: 'src/a.js', changeType: 'modified' }],
      testRecommendations: [{ path: 'tests/a.test.js', classification: 'dependency_evidence' }],
    });
    assert.equal(review.analysisType, 'static_change_review');
    assert.equal(review.aiAssisted, false);
    assert.equal(review.summary.changedFileCount, 1);
    assert.equal(review.summary.relevantTestCount, 1);

    const health = summarizeHealthReport({
      indexVersion: 3,
      scoreProvided: false,
      metrics: { nodeCount: 85, importCycleCount: 0 },
      findings: [{ type: 'HIGH_FAN_IN', severity: 'medium', file: 'src/core.js' }],
    });
    assert.equal(health.analysisType, 'static_architectural_health');
    assert.equal(health.scoreProvided, false);
    assert.equal(health.metrics.nodeCount, 85);
    assert.equal(health.findings.length, 1);
  });
});
