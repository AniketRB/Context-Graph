import { useEffect, useMemo } from 'react';
import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import type { GraphEdge, GraphNode, GraphPayload, GraphView } from '@contextgraph/shared';
import { STATUS_ICON, TYPE_ICON } from './ui';

const W = 210;
const H = 62;

function GNode({ data, selected }: NodeProps) {
  const n = data.node as GraphNode;
  const dim = data.dim as boolean;
  const color = n.color ?? 'var(--muted)';
  const shape = n.type === 'mode' ? 'rounded-full' : n.type === 'checkpoint' ? 'rounded-sm' : 'rounded-lg';
  return (
    <div
      className={`card ${shape} px-2 py-1 text-[12px] leading-tight transition-opacity`}
      style={{ width: W, minHeight: H - 14, opacity: dim ? 0.25 : 1, borderLeft: `5px solid ${color}`, outline: selected ? '2px solid var(--accent)' : undefined, borderStyle: n.type === 'branch' ? 'dashed' : 'solid' }}
      title={n.label}
      data-testid={`node-${n.type}`}
    >
      <Handle type="target" position={data.dir === 'LR' ? Position.Left : Position.Top} style={{ opacity: 0 }} />
      <div className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-muted">
        <span aria-hidden>{TYPE_ICON[n.type]}</span>
        <span>{n.type}</span>
        {n.status && n.type === 'task' && (
          <span className="ml-auto normal-case">
            {STATUS_ICON[n.status]} {n.status.replace('_', ' ')}
          </span>
        )}
        {n.type === 'mode' && n.status === 'active-focus' && <span className="ml-auto normal-case text-accent">● active</span>}
      </div>
      <div className="font-medium line-clamp-2 break-words">{n.label}</div>
      {n.sublabel && <div className="text-[10.5px] text-muted truncate">{n.sublabel}</div>}
      <Handle type="source" position={data.dir === 'LR' ? Position.Right : Position.Bottom} style={{ opacity: 0 }} />
    </div>
  );
}
const nodeTypes = { g: GNode };

function layout(g: GraphPayload, view: GraphView, dim: Set<string> | null, showRel: boolean) {
  const dir = view === 'timeline' ? 'LR' : 'TB';
  const nodes: Node[] = [];
  if (view === 'timeline') {
    // Chronological lanes by node type: x = time order, y = lane.
    const lanes = ['prompt', 'task', 'decision', 'checkpoint', 'branch'];
    const sorted = [...g.nodes].sort((a, b) => (a.ts ?? '').localeCompare(b.ts ?? ''));
    const colOf = new Map<string, number>();
    sorted.forEach((n, i) => colOf.set(n.id, i));
    for (const n of sorted) {
      const lane = Math.max(0, lanes.indexOf(n.type));
      nodes.push({ id: n.id, type: 'g', position: { x: (colOf.get(n.id) ?? 0) * (W + 24), y: lane * (H + 40) }, data: { node: n, dim: dim ? !dim.has(n.id) : false, dir }, draggable: true });
    }
  } else {
    const dg = new dagre.graphlib.Graph();
    dg.setGraph({ rankdir: 'TB', nodesep: 36, ranksep: 70 });
    dg.setDefaultEdgeLabel(() => ({}));
    for (const n of g.nodes) dg.setNode(n.id, { width: W, height: H });
    for (const e of g.edges) if (e.kind !== 'next' || true) dg.setEdge(e.source, e.target);
    dagre.layout(dg);
    for (const n of g.nodes) {
      const p = dg.node(n.id);
      nodes.push({ id: n.id, type: 'g', position: { x: (p?.x ?? 0) - W / 2, y: (p?.y ?? 0) - H / 2 }, data: { node: n, dim: dim ? !dim.has(n.id) : false, dir }, draggable: true });
    }
  }
  const structural = new Set(['contains', 'in-mode', 'originated', 'checkpoint', 'decided', 'branch', 'next', 'explores-structure']);
  const edges: Edge[] =
    view === 'timeline'
      ? []
      : g.edges
          .filter((e) => showRel || structural.has(e.kind))
          .map((e: GraphEdge) => {
            const semantic = !structural.has(e.kind);
            const suggested = e.status === 'suggested';
            return {
              id: e.id,
              source: e.source,
              target: e.target,
              label: semantic ? (suggested ? `${e.kind}? ${Math.round((e.confidence ?? 0) * 100)}%` : e.kind) : undefined,
              animated: suggested,
              markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
              style: { strokeWidth: semantic ? 2 : 1, strokeDasharray: suggested ? '5 4' : undefined, stroke: semantic ? 'var(--accent)' : 'var(--border)', opacity: dim && !(dim.has(e.source) && dim.has(e.target)) ? 0.15 : 1 },
              labelBgPadding: [3, 2] as [number, number],
            };
          });
  return { nodes, edges };
}

function Inner({ graph, view, selectedId, onSelect, search, focus, showRel }: { graph: GraphPayload; view: GraphView; selectedId: string | null; onSelect: (n: GraphNode | null) => void; search: string; focus: boolean; showRel: boolean }) {
  const rf = useReactFlow();
  const dim = useMemo(() => {
    const ids = new Set<string>();
    const s = search.trim().toLowerCase();
    if (s) for (const n of graph.nodes) if (`${n.label} ${n.sublabel ?? ''} ${n.type} ${n.status ?? ''}`.toLowerCase().includes(s)) ids.add(n.id);
    if (focus && selectedId) {
      ids.add(selectedId);
      for (const e of graph.edges) {
        if (e.source === selectedId) ids.add(e.target);
        if (e.target === selectedId) ids.add(e.source);
      }
    }
    return s || (focus && selectedId) ? ids : null;
  }, [graph, search, focus, selectedId]);
  const { nodes, edges } = useMemo(() => layout(graph, view, dim, showRel), [graph, view, dim, showRel]);
  useEffect(() => {
    const t = setTimeout(() => rf.fitView({ padding: 0.15, duration: 200 }), 60);
    return () => clearTimeout(t);
    // refit only when the set of nodes changes, not on selection
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph.nodes.length, view]);
  return (
    <ReactFlow
      nodes={nodes.map((n) => ({ ...n, selected: n.id === selectedId }))}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodeClick={(_, n) => onSelect((n.data as any).node)}
      onPaneClick={() => onSelect(null)}
      nodesConnectable={false}
      minZoom={0.1}
      maxZoom={2}
      fitView
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={20} color="var(--border)" />
      <Controls showInteractive={false} />
      <MiniMap pannable zoomable nodeColor={(n) => ((n.data as any).node?.color as string) ?? '#94a3b8'} />
    </ReactFlow>
  );
}

export function GraphCanvas(props: { graph: GraphPayload; view: GraphView; selectedId: string | null; onSelect: (n: GraphNode | null) => void; search: string; focus: boolean; showRel: boolean }) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  );
}
