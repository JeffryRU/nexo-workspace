import { AgentModelContext, BlockView } from './blocks.tsx'
import type { AgentPaneModel } from './pane-model.ts'
import './agent.css'

/**
 * Un permiso o una pregunta fuera de su conversación (tablero, lista estrecha). Es el mismo bloque del panel: enseña
 * todo el detalle y todas las opciones, y responde a ese bloque exacto.
 */
export function PendingCard(props: { agent: AgentPaneModel; blockId: string }) {
  return (
    <AgentModelContext.Provider value={props.agent}>
      <BlockView id={props.blockId} />
    </AgentModelContext.Provider>
  )
}
