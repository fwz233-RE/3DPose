import { PoseEngine } from './PoseEngine'
import type { RenderBatchResult, SceneSpec } from './types'

declare global {
  interface Window {
    __poseEngineReady?: boolean
    __poseEngine?: {
      renderScene: (spec: SceneSpec) => Promise<RenderBatchResult>
      inspectModelRig: (modelUrl: string) => Promise<{
        model: string
        mapped_standard_bones: string[]
        raw_bone_count: number
        raw_bones: string[]
      }>
    }
  }
}

const host = document.getElementById('canvas-host')!
const engine = new PoseEngine(host)

window.__poseEngine = {
  renderScene: (spec: SceneSpec) => engine.renderScene(spec),
  inspectModelRig: (modelUrl: string) => engine.inspectModelRig(modelUrl),
}
window.__poseEngineReady = true
console.log('[3DPose] PoseEngine ready on window.__poseEngine')
