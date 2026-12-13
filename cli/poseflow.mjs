#!/usr/bin/env node
/**
 * cli/poseflow.mjs
 * Unified Agent-Native CLI & Persistent HTTP Workflow Server for 3DPose.
 *
 * Entrances:
 *   node cli/poseflow.mjs extract-image --input <img_path> [--out pose.json] [--height-cm 170]
 *   node cli/poseflow.mjs extract-video --input <vid_path> [--timestamps 0.5,1.2] [--max-frames 4] [--save-frames dir] [--out seq.json]
 *   node cli/poseflow.mjs render        --scene <scene.json> [--profile profile.json] --out-dir <dir>
 *   node cli/poseflow.mjs from-image    --input <img_path> [--profile profile.json] [--template scene.json] --out-dir <dir>
 *   node cli/poseflow.mjs from-video    --input <vid_path> [--timestamps 0.5,1.2] [--profile profile.json] [--template scene.json] --out-dir <dir>
 *   node cli/poseflow.mjs inspect-rig   --model <fbx_glb_vrm_path>
 *   node cli/poseflow.mjs serve         [--port 7872]
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const DIST_DIR = path.join(ROOT_DIR, 'dist')
const PUBLIC_DIR = path.join(ROOT_DIR, 'public')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.fbx': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.vrm': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
}

function resolvePythonExe() {
  if (process.env.POSEFLOW_PYTHON && fs.existsSync(process.env.POSEFLOW_PYTHON)) {
    return process.env.POSEFLOW_PYTHON
  }
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Python312\\python.exe',
        'C:\\Python311\\python.exe',
      ]
    : [
        '/usr/bin/python3',
        '/usr/local/bin/python3',
      ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return process.platform === 'win32' ? 'python' : 'python3'
}

function resolveBrowserExe() {
  if (process.env.POSEFLOW_BROWSER && fs.existsSync(process.env.POSEFLOW_BROWSER)) {
    return process.env.POSEFLOW_BROWSER
  }
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ]
    : process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
        ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  throw new Error('No local Chrome/Chromium or Edge executable found. Set POSEFLOW_BROWSER.')
}

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next
        i++
      } else {
        flags[key] = true
      }
    } else if (token.startsWith('-') && token.length === 2) {
      const shortMap = { i: 'input', o: 'out', p: 'profile', s: 'scene', t: 'timestamps' }
      const key = shortMap[token[1]] || token[1]
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('-')) {
        flags[key] = next
        i++
      } else {
        flags[key] = true
      }
    } else {
      positional.push(token)
    }
  }
  return { cmd: positional[0], positional: positional.slice(1), flags }
}

function runPythonExtractor(args) {
  const py = resolvePythonExe()
  return new Promise((resolve, reject) => {
    const proc = spawn(py, ['-m', 'extractor', ...args], {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf-8')
    })
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf-8')
    })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Extractor exited with code ${code}: ${stderr || stdout}`))
      } else {
        resolve({ stdout, stderr })
      }
    })
  })
}

/**
 * Start a lightweight static HTTP server serving dist/, public/, and /__local__?path=<absPath>
 * so any external project's FBX/GLB/VRM/PoseJSON anywhere on disk loads cleanly in WebGL.
 */
function startAssetServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const parsed = new URL(req.url || '/', 'http://127.0.0.1')
        if (parsed.pathname === '/__local__') {
          const target = parsed.searchParams.get('path')
          if (!target || !fs.existsSync(target)) {
            res.writeHead(404)
            res.end('Not found')
            return
          }
          const ext = path.extname(target).toLowerCase()
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*',
          })
          fs.createReadStream(target).pipe(res)
          return
        }

        const relPath = decodeURIComponent(parsed.pathname === '/' ? '/index.html' : parsed.pathname)
        const safeRel = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '')
        let filePath = path.join(DIST_DIR, safeRel)
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(PUBLIC_DIR, safeRel)
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          res.writeHead(404)
          res.end('Not found')
          return
        }
        const ext = path.extname(filePath).toLowerCase()
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Access-Control-Allow-Origin': '*',
        })
        fs.createReadStream(filePath).pipe(res)
      } catch (err) {
        res.writeHead(500)
        res.end(String(err))
      }
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` })
    })
  })
}

function rewriteAssetUrl(rawPath, baseDir) {
  if (!rawPath || typeof rawPath !== 'string') return rawPath
  if (rawPath.startsWith('http://') || rawPath.startsWith('https://') || rawPath.startsWith('/__local__')) {
    return rawPath
  }
  // Built-in public paths like /models/anime_female.fbx
  if (rawPath.startsWith('/models/') || rawPath.startsWith('/poses/')) {
    const pubCandidate = path.join(PUBLIC_DIR, rawPath)
    if (fs.existsSync(pubCandidate)) return rawPath
  }
  const absCandidate = path.isAbsolute(rawPath) ? rawPath : path.resolve(baseDir || process.cwd(), rawPath)
  if (fs.existsSync(absCandidate)) {
    const ext = path.extname(absCandidate)
    return `/__local__?path=${encodeURIComponent(absCandidate)}&ext=${encodeURIComponent(ext)}`
  }
  return rawPath
}

function prepareSceneSpecPaths(spec, sceneBaseDir, profileBaseDir) {
  const cloned = JSON.parse(JSON.stringify(spec))

  if (cloned.profile) {
    if (cloned.profile.cast) {
      for (const c of Object.values(cloned.profile.cast)) {
        if (c.model) c.model = rewriteAssetUrl(c.model, profileBaseDir)
        if (c.pose?.pose_url) c.pose.pose_url = rewriteAssetUrl(c.pose.pose_url, profileBaseDir)
      }
    }
    if (cloned.profile.props_catalog) {
      for (const p of Object.values(cloned.profile.props_catalog)) {
        if (p.model) p.model = rewriteAssetUrl(p.model, profileBaseDir)
      }
    }
  }

  for (const a of cloned.actors || []) {
    if (a.model) a.model = rewriteAssetUrl(a.model, sceneBaseDir)
    if (a.pose?.pose_url) a.pose.pose_url = rewriteAssetUrl(a.pose.pose_url, sceneBaseDir)
  }

  for (const p of cloned.props || []) {
    if (p.model) p.model = rewriteAssetUrl(p.model, sceneBaseDir)
  }

  return cloned
}

function dataUrlToBuffer(dataUrl) {
  const idx = dataUrl.indexOf(',')
  return Buffer.from(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl, 'base64')
}

function writeRenderOutputs(result, outDir) {
  fs.mkdirSync(outDir, { recursive: true })
  const savedFiles = { shots: {}, contact_sheet: null, report: null }

  for (const shot of result.shots) {
    savedFiles.shots[shot.shot_id] = {}
    for (const [pass, dataUrl] of Object.entries(shot.images)) {
      if (!dataUrl) continue
      const filePath = path.join(outDir, `${shot.shot_id}_${pass}.png`)
      fs.writeFileSync(filePath, dataUrlToBuffer(dataUrl))
      savedFiles.shots[shot.shot_id][pass] = filePath
    }
  }

  if (result.contact_sheet_data_url) {
    const csPath = path.join(outDir, 'contact_sheet.png')
    fs.writeFileSync(csPath, dataUrlToBuffer(result.contact_sheet_data_url))
    savedFiles.contact_sheet = csPath
  }

  const reportData = {
    diagnostics_summary: result.diagnostics_summary,
    shots: result.shots.map((s) => ({
      shot_id: s.shot_id,
      width: s.width,
      height: s.height,
      focal_mm: s.focal_mm,
      files: savedFiles.shots[s.shot_id],
      diagnostic: s.diagnostic,
    })),
    contact_sheet: savedFiles.contact_sheet,
    actor_world_joints_cm: result.actor_world_joints_cm,
  }

  const reportPath = path.join(outDir, 'report.json')
  fs.writeFileSync(reportPath, JSON.stringify(reportData, null, 2), 'utf-8')
  savedFiles.report = reportPath
  return reportData
}

class HeadlessWebGLWorker {
  constructor() {
    this.assetServer = null
    this.browser = null
    this.page = null
  }

  async init() {
    if (this.page) return
    if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
      throw new Error('dist/index.html not found. Run `npm run build` in the repository root first.')
    }
    this.assetServer = await startAssetServer()
    this.browser = await chromium.launch({
      executablePath: resolveBrowserExe(),
      headless: true,
      args: [
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--use-angle=d3d11',
        '--disable-web-security',
      ],
    })
    const context = await this.browser.newContext({ viewport: { width: 1280, height: 720 } })
    this.page = await context.newPage()
    this.page.on('pageerror', (err) => {
      console.error('[WebGL PageError]', err.message)
    })
    await this.page.goto(this.assetServer.baseUrl, { waitUntil: 'networkidle' })
    await this.page.waitForFunction(() => window.__poseEngineReady === true, null, { timeout: 15000 })
  }

  async renderScene(preparedSpec) {
    await this.init()
    return await this.page.evaluate(async (s) => {
      return await window.__poseEngine.renderScene(s)
    }, preparedSpec)
  }

  async inspectRig(rewrittenModelUrl) {
    await this.init()
    return await this.page.evaluate(async (u) => {
      return await window.__poseEngine.inspectModelRig(u)
    }, rewrittenModelUrl)
  }

  async close() {
    if (this.browser) {
      await this.browser.close()
      this.browser = null
      this.page = null
    }
    if (this.assetServer) {
      this.assetServer.server.close()
      this.assetServer = null
    }
  }
}

function buildSceneFromExtractedPose(extractedData, profileSpec, templateSpec) {
  const people = extractedData.people || []
  if (people.length === 0) {
    throw new Error('No detected people in extracted pose JSON.')
  }

  const castKeys = profileSpec?.cast ? Object.keys(profileSpec.cast) : []
  const actors = []

  if (templateSpec?.actors && templateSpec.actors.length > 0) {
    for (let i = 0; i < templateSpec.actors.length; i++) {
      const tActor = JSON.parse(JSON.stringify(templateSpec.actors[i]))
      const personIdx = tActor.extracted_person_index ?? i
      const person = people[Math.min(personIdx, people.length - 1)]
      tActor.pose = {
        ...tActor.pose,
        type: 'extracted',
        extracted_person: person,
        use_extracted_position: tActor.pose?.use_extracted_position ?? (people.length > 1 && !tActor.position_cm),
        use_extracted_root_rotation: tActor.pose?.use_extracted_root_rotation ?? true,
      }
      actors.push(tActor)
    }
  } else {
    for (let i = 0; i < people.length; i++) {
      const castId = castKeys[i]
      actors.push({
        id: castId || `actor_${i}`,
        cast_id: castId,
        model: castId ? undefined : i === 0 ? '/models/anime_female.fbx' : '/models/human_male.glb',
        clay_value: i === 0 ? 0.80 : Math.max(0.35, 0.50 - (i - 1) * 0.12),
        pose: {
          type: 'extracted',
          extracted_person: people[i],
          use_extracted_position: people.length > 1,
          use_extracted_root_rotation: true,
        },
      })
    }
  }

  const allActorIds = actors.map((a) => a.id)
  const defaultShots = [
    {
      id: 'shot01_front_50mm',
      aspect: '3:4',
      focal_mm: 50,
      framing: {
        include_actors: allActorIds.length > 1 ? allActorIds : undefined,
        target_actor_id: allActorIds[0],
        shot_size: 'ws',
        azimuth_deg: 0,
        elevation_deg: 4,
      },
      passes: ['clay', 'depth'],
    },
    {
      id: 'shot02_angle_35mm',
      aspect: '16:9',
      focal_mm: 35,
      framing: {
        include_actors: allActorIds.length > 1 ? allActorIds : undefined,
        target_actor_id: allActorIds[0],
        shot_size: 'mls',
        azimuth_deg: 34,
        elevation_deg: -12,
      },
      passes: ['clay'],
    },
    {
      id: 'shot03_closeup_85mm',
      aspect: '16:9',
      focal_mm: 85,
      framing: {
        target_actor_id: allActorIds[0],
        shot_size: 'mcu',
        azimuth_deg: -24,
        elevation_deg: 3,
      },
      passes: ['clay'],
    },
  ]

  return {
    profile: profileSpec,
    stage: templateSpec?.stage || { background_grey: 0.84, ground_grey: 0.74, light_preset: 'studio' },
    actors,
    props: templateSpec?.props || [],
    constraints: templateSpec?.constraints || [],
    shots: templateSpec?.shots && templateSpec.shots.length > 0 ? templateSpec.shots : defaultShots,
    contact_sheet: templateSpec?.contact_sheet !== false,
  }
}

async function runServe(port) {
  const worker = new HeadlessWebGLWorker()
  await worker.init()
  console.log(`[poseflow] Warm WebGL 3D Engine initialized.`)

  const readJsonBody = (req) =>
    new Promise((resolve, reject) => {
      let raw = ''
      req.on('data', (c) => {
        raw += c
      })
      req.on('end', () => {
        try {
          resolve(raw ? JSON.parse(raw) : {})
        } catch (e) {
          reject(e)
        }
      })
      req.on('error', reject)
    })

  const sendJson = (res, code, data) => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    })
    res.end(JSON.stringify(data, null, 2))
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      sendJson(res, 204, {})
      return
    }
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        sendJson(res, 200, { status: 'ok', service: '3dpose-poseflow', webgl: 'ready' })
        return
      }

      if (req.method === 'POST' && url.pathname === '/api/render') {
        const body = await readJsonBody(req)
        const sceneSpec = body.scene
        const outDir = body.out_dir ? path.resolve(body.out_dir) : path.join(ROOT_DIR, 'output', `run_${Date.now()}`)
        if (body.profile && !sceneSpec.profile) sceneSpec.profile = body.profile
        const prepared = prepareSceneSpecPaths(sceneSpec, body.base_dir || ROOT_DIR, body.profile_dir || ROOT_DIR)
        const result = await worker.renderScene(prepared)
        const report = writeRenderOutputs(result, outDir)
        sendJson(res, 200, { out_dir: outDir, ...report })
        return
      }

      if (req.method === 'POST' && url.pathname === '/api/inspect-rig') {
        const body = await readJsonBody(req)
        const modelUrl = rewriteAssetUrl(body.model, body.base_dir || ROOT_DIR)
        const info = await worker.inspectRig(modelUrl)
        sendJson(res, 200, info)
        return
      }

      if (req.method === 'POST' && url.pathname === '/api/extract/image') {
        const body = await readJsonBody(req)
        const tmpOut = path.join(os.tmpdir(), `poseflow_tmp_pose_${Date.now()}.json`)
        await runPythonExtractor([
          'image',
          '--input',
          path.resolve(body.image_path),
          '--height-cm',
          String(body.reference_height_cm || 170),
          '--out',
          tmpOut,
        ])
        const data = JSON.parse(fs.readFileSync(tmpOut, 'utf-8'))
        fs.unlinkSync(tmpOut)
        sendJson(res, 200, data)
        return
      }

      if (req.method === 'POST' && url.pathname === '/api/from-image') {
        const body = await readJsonBody(req)
        const outDir = body.out_dir ? path.resolve(body.out_dir) : path.join(ROOT_DIR, 'output', `img_${Date.now()}`)
        fs.mkdirSync(outDir, { recursive: true })
        const posePath = path.join(outDir, 'extracted_pose_3d.json')
        await runPythonExtractor([
          'image',
          '--input',
          path.resolve(body.image_path),
          '--height-cm',
          String(body.reference_height_cm || 170),
          '--out',
          posePath,
        ])
        const extracted = JSON.parse(fs.readFileSync(posePath, 'utf-8'))
        const sceneSpec = buildSceneFromExtractedPose(extracted, body.profile, body.template)
        const prepared = prepareSceneSpecPaths(sceneSpec, body.base_dir || ROOT_DIR, body.profile_dir || ROOT_DIR)
        const result = await worker.renderScene(prepared)
        const report = writeRenderOutputs(result, outDir)
        sendJson(res, 200, { out_dir: outDir, extracted_pose_json: posePath, ...report })
        return
      }

      sendJson(res, 404, { error: `Unknown endpoint ${req.method} ${url.pathname}` })
    } catch (err) {
      sendJson(res, 400, { error: err.message || String(err) })
    }
  })

  server.listen(port, '127.0.0.1', () => {
    console.log(`[poseflow] Unified HTTP Workflow Server listening on http://127.0.0.1:${port}`)
  })
}

async function main() {
  const { cmd, flags } = parseArgs(process.argv.slice(2))

  if (!cmd || cmd === 'help' || flags.help) {
    console.log(`Usage:
  node cli/poseflow.mjs extract-image --input <img_path> [--out pose.json] [--height-cm 170]
  node cli/poseflow.mjs extract-video --input <vid_path> [--timestamps 0.5,1.2] [--max-frames 4] [--save-frames dir] [--out seq.json]
  node cli/poseflow.mjs render        --scene <scene.json> [--profile profile.json] --out-dir <dir>
  node cli/poseflow.mjs from-image    --input <img_path> [--profile profile.json] [--template scene.json] --out-dir <dir>
  node cli/poseflow.mjs from-video    --input <vid_path> [--timestamps 0.5,1.2] [--profile profile.json] [--template scene.json] --out-dir <dir>
  node cli/poseflow.mjs inspect-rig   --model <fbx_glb_vrm_path>
  node cli/poseflow.mjs serve         [--port 7872]`)
    return
  }

  if (cmd === 'serve') {
    await runServe(Number(flags.port || 7872))
    return
  }

  if (cmd === 'extract-image') {
    if (!flags.input) throw new Error('Missing --input <image_path>')
    const pyArgs = ['image', '--input', path.resolve(flags.input)]
    if (flags['height-cm']) pyArgs.push('--height-cm', String(flags['height-cm']))
    if (flags.names) pyArgs.push('--names')
    if (flags.out) pyArgs.push('--out', path.resolve(flags.out))
    const { stdout } = await runPythonExtractor(pyArgs)
    console.log(stdout.trim())
    return
  }

  if (cmd === 'extract-video') {
    if (!flags.input) throw new Error('Missing --input <video_path>')
    const pyArgs = ['video', '--input', path.resolve(flags.input)]
    if (flags.timestamps) pyArgs.push('--timestamps', String(flags.timestamps))
    if (flags['max-frames']) pyArgs.push('--max-frames', String(flags['max-frames']))
    if (flags['save-frames']) pyArgs.push('--save-frames', path.resolve(flags['save-frames']))
    if (flags['height-cm']) pyArgs.push('--height-cm', String(flags['height-cm']))
    if (flags.out) pyArgs.push('--out', path.resolve(flags.out))
    const { stdout } = await runPythonExtractor(pyArgs)
    console.log(stdout.trim())
    return
  }

  const worker = new HeadlessWebGLWorker()
  try {
    if (cmd === 'inspect-rig') {
      if (!flags.model) throw new Error('Missing --model <path_or_url>')
      const url = rewriteAssetUrl(flags.model, process.cwd())
      const info = await worker.inspectRig(url)
      console.log(JSON.stringify(info, null, 2))
      return
    }

    if (cmd === 'render') {
      if (!flags.scene) throw new Error('Missing --scene <scene.json>')
      const scenePath = path.resolve(flags.scene)
      const sceneSpec = JSON.parse(fs.readFileSync(scenePath, 'utf-8'))
      let profileDir = path.dirname(scenePath)
      if (flags.profile) {
        const profPath = path.resolve(flags.profile)
        sceneSpec.profile = JSON.parse(fs.readFileSync(profPath, 'utf-8'))
        profileDir = path.dirname(profPath)
      }
      const outDir = path.resolve(flags['out-dir'] || path.join(ROOT_DIR, 'output', 'render'))
      const prepared = prepareSceneSpecPaths(sceneSpec, path.dirname(scenePath), profileDir)
      const result = await worker.renderScene(prepared)
      const report = writeRenderOutputs(result, outDir)
      console.log(JSON.stringify({ out_dir: outDir, ...report.diagnostics_summary, contact_sheet: report.contact_sheet, shots: report.shots.map((s) => ({ id: s.shot_id, files: s.files, passed: s.diagnostic.passed })) }, null, 2))
      return
    }

    if (cmd === 'from-image') {
      if (!flags.input && !flags.extracted) throw new Error('Missing --input <image_path> or --extracted <pose.json>')
      const outDir = path.resolve(flags['out-dir'] || path.join(ROOT_DIR, 'output', 'from_image'))
      fs.mkdirSync(outDir, { recursive: true })

      let posePath = flags.extracted ? path.resolve(flags.extracted) : path.join(outDir, 'extracted_pose_3d.json')
      if (!flags.extracted) {
        await runPythonExtractor([
          'image',
          '--input',
          path.resolve(flags.input),
          '--height-cm',
          String(flags['height-cm'] || 170),
          '--out',
          posePath,
        ])
      }
      const extracted = JSON.parse(fs.readFileSync(posePath, 'utf-8'))
      const profileSpec = flags.profile ? JSON.parse(fs.readFileSync(path.resolve(flags.profile), 'utf-8')) : undefined
      const profileDir = flags.profile ? path.dirname(path.resolve(flags.profile)) : ROOT_DIR
      const templateSpec = flags.template ? JSON.parse(fs.readFileSync(path.resolve(flags.template), 'utf-8')) : undefined
      const templateDir = flags.template ? path.dirname(path.resolve(flags.template)) : ROOT_DIR

      const sceneSpec = buildSceneFromExtractedPose(extracted, profileSpec, templateSpec)
      fs.writeFileSync(path.join(outDir, 'generated_scene.json'), JSON.stringify(sceneSpec, null, 2), 'utf-8')
      const prepared = prepareSceneSpecPaths(sceneSpec, templateDir, profileDir)
      const result = await worker.renderScene(prepared)
      const report = writeRenderOutputs(result, outDir)
      console.log(JSON.stringify({ out_dir: outDir, person_count: extracted.person_count, ...report.diagnostics_summary, contact_sheet: report.contact_sheet, shots: report.shots.map((s) => ({ id: s.shot_id, files: s.files, passed: s.diagnostic.passed })) }, null, 2))
      return
    }

    if (cmd === 'from-video') {
      if (!flags.input) throw new Error('Missing --input <video_path>')
      const outDir = path.resolve(flags['out-dir'] || path.join(ROOT_DIR, 'output', 'from_video'))
      fs.mkdirSync(outDir, { recursive: true })
      const seqPath = path.join(outDir, 'extracted_video_3d.json')
      const framesDir = path.join(outDir, 'source_frames')

      const pyArgs = ['video', '--input', path.resolve(flags.input), '--save-frames', framesDir, '--out', seqPath]
      if (flags.timestamps) pyArgs.push('--timestamps', String(flags.timestamps))
      if (flags['max-frames']) pyArgs.push('--max-frames', String(flags['max-frames']))
      await runPythonExtractor(pyArgs)

      const seqData = JSON.parse(fs.readFileSync(seqPath, 'utf-8'))
      const profileSpec = flags.profile ? JSON.parse(fs.readFileSync(path.resolve(flags.profile), 'utf-8')) : undefined
      const profileDir = flags.profile ? path.dirname(path.resolve(flags.profile)) : ROOT_DIR
      const templateSpec = flags.template ? JSON.parse(fs.readFileSync(path.resolve(flags.template), 'utf-8')) : undefined
      const templateDir = flags.template ? path.dirname(path.resolve(flags.template)) : ROOT_DIR

      const summaryFrames = []
      for (const frame of seqData.frames || []) {
        if (frame.status !== 'ok' || !frame.people?.length) {
          summaryFrames.push({ sample_index: frame.sample_index, timestamp_sec: frame.timestamp_sec, status: frame.status })
          continue
        }
        const fDir = path.join(outDir, `frame_${String(frame.sample_index).padStart(3, '0')}`)
        const sceneSpec = buildSceneFromExtractedPose({ people: frame.people }, profileSpec, templateSpec)
        const prepared = prepareSceneSpecPaths(sceneSpec, templateDir, profileDir)
        const result = await worker.renderScene(prepared)
        const report = writeRenderOutputs(result, fDir)
        summaryFrames.push({
          sample_index: frame.sample_index,
          timestamp_sec: frame.timestamp_sec,
          out_dir: fDir,
          contact_sheet: report.contact_sheet,
          all_passed: report.diagnostics_summary.all_passed,
        })
      }
      console.log(JSON.stringify({ out_dir: outDir, sampled_count: seqData.sampled_count, frames: summaryFrames }, null, 2))
      return
    }

    throw new Error(`Unknown command: ${cmd}`)
  } finally {
    await worker.close()
  }
}

main().catch((err) => {
  console.error(`[poseflow ERROR] ${err.stack || err.message || err}`)
  process.exit(1)
})
