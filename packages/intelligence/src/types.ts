import type { AnalysisMethod } from '@contextgraph/shared';

export interface ModeCandidate {
  slug: string;
  name: string;
  confidence: number;
  evidence: string[];
}
export interface SegmentAnalysis {
  text: string;
  modes: ModeCandidate[];
  isTask: boolean;
  taskTitle: string | null;
}
export interface Analysis {
  method: AnalysisMethod;
  declaredModes: { name: string; evidence: string }[];
  segments: SegmentAnalysis[];
  decisions: string[];
  completionClaims: string[];
  verificationEvidence: string[];
  blockers: string[];
  pivotPhrases: string[];
  files: string[];
  providerNote?: string;
}
export interface AnalysisContext {
  modes: { slug: string; name: string; keywords: string[] }[];
}
export interface IntelligenceProvider {
  readonly name: string;
  readonly method: AnalysisMethod;
  readonly external: boolean;
  status(): { available: boolean; detail: string };
  analyze(text: string, role: 'user' | 'assistant', ctx: AnalysisContext): Promise<Analysis | null>;
}
