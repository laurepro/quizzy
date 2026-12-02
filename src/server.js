const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const http = require('http')
const { Readable } = require('stream')
const { pipeline } = require('stream/promises')
const QRCode = require('qrcode')
const { Server } = require('socket.io')
const autoQuestion = require('./autoQuestion')

const projectRoot = path.resolve(__dirname, '..')
try {
  process.loadEnvFile(path.join(projectRoot, '.env'))
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const ensureStartupData = async (loadEntries) => {
  await Promise.all(['scripts', 'routes'].map((directory) => (
    fs.promises.mkdir(path.join(projectRoot, directory), { recursive: true })
  )))

  for (const { name, url, file } of loadEntries) {
    const targetPath = path.resolve(projectRoot, file)
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true })
    try {
      const targetStat = await fs.promises.stat(targetPath)
      if (targetStat.isFile()) {
        console.log(`Startup file already exists, skipping ${name}: ${file}`)
        continue
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }

    const temporaryPath = `${targetPath}.${process.pid}.tmp`
    try {
      console.log(`Downloading ${name} from ${url}`)
      const response = await fetch(url, { redirect: 'follow' })
      if (!response.ok || !response.body) {
        throw new Error(`Download failed (${response.status} ${response.statusText})`)
      }
      await pipeline(
        Readable.fromWeb(response.body),
        fs.createWriteStream(temporaryPath, { flags: 'wx' })
      )
      await fs.promises.rename(temporaryPath, targetPath)
      console.log(`Downloaded ${name} to ${file}`)
    } catch (error) {
      await fs.promises.unlink(temporaryPath).catch(() => {})
      throw new Error(`Unable to initialize ${name}: ${error.message}`)
    }
  }
}

const staticBasePath = path.join(projectRoot, 'static')
const staticRootPath = path.resolve(staticBasePath)
const pageRoutes = {
  '/user': 'user.html',
  '/board': 'board.html',
  '/host': 'host.html'
}
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.mp3': 'audio/mpeg',
  '.ttf': 'font/ttf',
  '.aup3': 'application/octet-stream'
}
const getNetworkAddress = () => {
  const interfaces = os.networkInterfaces()

  // Récupère toutes les adresses IPv4 non internes avec le nom de leur interface
  const candidates = []
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (!addresses) continue
    for (const addr of addresses) {
      if (addr.family === 'IPv4' && !addr.internal && addr.address) {
        candidates.push({ name, address: addr.address })
      }
    }
  }

  // 1. Priorité absolue : interface Wi-Fi Direct (ex. p2p-wlan0-0, p2p0)
  const wifiDirect = candidates.find(({ name }) => /^p2p/i.test(name))
  if (wifiDirect) {
    return wifiDirect.address
  }

  // 2. Repli : Wi-Fi standard ou autre interface externe (ex. wlan0, swlan0, eth0)
  const fallback = candidates.find(({ name }) => !/^lo/i.test(name))
  if (fallback) {
    return fallback.address
  }

  return '127.0.0.1'
}
const getAvatarList = () => {
  const avatarPath = path.resolve(staticBasePath, 'avatar')

  return fs.readdirSync(avatarPath, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `/avatar/${encodeURIComponent(entry.name)}`)
    .sort()
}
const validAvatars = new Set(getAvatarList())
const isWithinStaticRoot = (filePath) => {
  const relativePath = path.relative(staticRootPath, filePath)
  return relativePath === '' || (
    relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  )
}
// Static file server
const staticServe = async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'same-origin')

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' })
    res.end()
    return
  }

  let requestPath
  let query
  try {
    const requestUrl = new URL(req.url, 'http://localhost')
    requestPath = decodeURIComponent(requestUrl.pathname)
    query = requestUrl.searchParams
  } catch {
    res.writeHead(400)
    res.end('Bad Request')
    return
  }

  if (requestPath === '/qrcode') {
    const target = query.keys().next().value || 'user'
    if (!['user', 'host'].includes(target)) {
      res.writeHead(400)
      res.end('Invalid QR code target')
      return
    }

    const forwardedProtocol = req.headers['x-forwarded-proto']
    const protocol = typeof forwardedProtocol === 'string' && forwardedProtocol.split(',')[0].trim() === 'https'
      ? 'https'
      : 'http'
    let requestPort = req.socket.localPort
    try {
      const requestHost = new URL(`${protocol}://${req.headers.host}`)
      if (requestHost.port) requestPort = Number(requestHost.port)
    } catch {}
    if (!Number.isInteger(requestPort) || requestPort < 1 || requestPort > 65535) {
      requestPort = req.socket.localPort
    }
    const connectionUrl = `${protocol}://${getNetworkAddress()}:${requestPort}/${target}`

    try {
      const qrCode = await QRCode.toBuffer(connectionUrl, { type: 'png', width: 400 })
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
      res.end(qrCode)
    } catch (error) {
      console.error('Unable to generate QR code', error)
      res.writeHead(500, 'Internal Server Error')
      res.end('Unable to generate QR code')
    }
    return
  }

  if (requestPath === '/avatar') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    })
    res.end(JSON.stringify(getAvatarList()))
    return
  }

  if (requestPath === '/' || requestPath === '') {
    res.writeHead(302, { Location: '/board' })
    res.end()
    return
  }

  const safePath = pageRoutes[requestPath] || requestPath.replace(/^\/+/, '')
  const fileLoc = path.resolve(staticRootPath, safePath)
  if (!isWithinStaticRoot(fileLoc)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  let resolvedFile
  let fileStats
  try {
    resolvedFile = await fs.promises.realpath(fileLoc)
    if (!isWithinStaticRoot(resolvedFile)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }
    fileStats = await fs.promises.stat(resolvedFile)
  } catch {
    res.writeHead(404, 'Not Found')
    res.end('404: File Not Found!')
    return
  }
  if (!fileStats.isFile()) {
    res.writeHead(404, 'Not Found')
    res.end('404: File Not Found!')
    return
  }

  res.writeHead(200, {
    'Content-Type': contentTypes[path.extname(resolvedFile).toLowerCase()] || 'application/octet-stream'
  })
  if (req.method === 'HEAD') {
    res.end()
  } else {
    const stream = fs.createReadStream(resolvedFile)
    stream.on('error', (error) => res.destroy(error))
    stream.pipe(res)
  }
}

const httpServer = http.createServer(staticServe)
const io = new Server(httpServer, {
  cors: { origin: false },
  allowRequest: (request, callback) => {
    const origin = request.headers.origin
    if (!origin) return callback(null, true)
    try {
      const originHost = new URL(origin).host.toLowerCase()
      const requestHost = request.headers.host?.toLowerCase()
      callback(null, Boolean(requestHost) && originHost === requestHost)
    } catch {
      callback(null, false)
    }
  }
})
const state = {
  active: false,
  buzzerLocked: false,
  gameMode: 'manual',
  autoSource: 'quizzapi',
  autoQuestion: null,
  answerCount: 4,
  answerOptions: ['A', 'B', 'C', 'D'],
  users: [],
  buzzes: []
}
const userSessions = new Map()
const userSessionGracePeriod = 15 * 60 * 1000
const answerSettings = {
  points: 1,
  aggressive: false
}
let manualAnswerPoints = answerSettings.points
let manualAggressiveMode = answerSettings.aggressive
const answerOptionValues = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').concat(
  Array.from({ length: 10 }, (_, index) => String(index + 1))
)
let manualAnswerCount = state.answerCount
const loadAutoConfig = () => {
  const configText = fs.readFileSync(path.join(__dirname, 'auto.yaml'), 'utf8')
  const sources = {}
  let sourceName = ''
  let section = ''
  let blockScalarKey = ''
  for (const line of configText.split(/\r?\n/)) {
    const indent = line.match(/^\s*/)[0].length
    const entry = line.trim()
    if (!entry || entry.startsWith('#')) continue
    if (indent === 0 && entry.endsWith(':')) {
      sourceName = entry.slice(0, -1).trim()
      sources[sourceName] = {}
      section = ''
      blockScalarKey = ''
      continue
    }
    if (!sourceName) continue
    if (blockScalarKey && indent >= 4) {
      sources[sourceName][blockScalarKey] += `${sources[sourceName][blockScalarKey] ? ' ' : ''}${entry}`
      continue
    }
    if (blockScalarKey && indent < 4) blockScalarKey = ''
    if (!entry.includes(':')) continue
    const separator = entry.indexOf(':')
    const key = entry.slice(0, separator).trim()
    const value = entry.slice(separator + 1).trim().replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (placeholder, variable) => (
      process.env[variable] ?? ''
    ))
    if (indent === 2) {
      if (key === 'prompt' && /^([>|])[-+]?$/.test(value)) {
        sources[sourceName][key] = ''
        blockScalarKey = key
        section = ''
        continue
      }
      if ((key === 'difficulties' || key === 'categories') && !value) {
        sources[sourceName][key] = {}
        section = key
      } else {
        sources[sourceName][key] = value
        section = ''
      }
      continue
    }
    if (indent === 4 && section) {
      sources[sourceName][section][key] = section === 'difficulties'
        ? Number(value)
        : value
    }
  }

  const quizzapi = sources.quizzapi
  const loadEntries = Object.entries(sources)
    .filter(([, source]) => source.type === 'load')
    .map(([name, source]) => ({ name, url: source.url, file: source.file }))
  if (
    quizzapi?.type !== 'api' || !quizzapi.url ||
    !quizzapi.difficulties || Object.keys(quizzapi.difficulties).length === 0 ||
    !quizzapi.categories || Object.keys(quizzapi.categories).length === 0 ||
    loadEntries.some(({ url, file }) => !url || !file)
  ) {
    throw new Error('Configuration auto.yaml invalide')
  }
  sources.loadEntries = loadEntries
  return sources
}
const autoConfig = loadAutoConfig()
const gameModeOptions = [
  { value: 'manual', label: 'Manuel', disabled: false },
  ...Object.entries(autoConfig)
    .filter(([, source]) => ['api', 'load', 'ai'].includes(source.type))
    .map(([sourceKey, source]) => ({
      value: sourceKey,
      label: source.name || sourceKey,
      disabled: false
    }))
]
let autoQuestionRequest = 0
let autoCorrectAnswer = null
let autoCorrectAnswerText = ''
let autoQuestionExplanation = ''
let autoQuestionValidated = false
const updateAnswerCount = (count) => {
  if (state.active || state.gameMode !== 'manual' || !Number.isInteger(count) || count < 2 || count > answerOptionValues.length) return
  if (state.answerCount === count) return
  state.answerCount = count
  manualAnswerCount = count
  state.answerOptions = answerOptionValues.slice(0, count)
  user.emit('answer-options-updated', state.answerOptions)
  host.emit('answer-options-updated', state.answerOptions)
  resetUserBuzzes()
}
const answerSettingsLocked = () => {
  const hasPendingAnswer = state.buzzes.some(({ answer }) => answer === null)
  const hasCorrectAnswer = state.buzzes.some(({ answer }) => answer === 'ok')
  return hasPendingAnswer && !hasCorrectAnswer
}

// socket.io namespaces
const host = io.of('/host')
const user = io.of('/user')
const board = io.of('/board')
const broadcastAnswerSettings = () => {
  const settings = { ...answerSettings, locked: answerSettingsLocked() }
  host.emit('answer-settings-updated', settings)
  board.emit('answer-settings-updated', settings)
  user.emit('answer-settings-updated', settings)
}
const inactivityTimeout = 15 * 60 * 1000
const maxUsers = 100
let inactivityTimer

const restartEvent = (reason = 'manual') => {
  console.log(`Restarting event (${reason})`)
  autoQuestionRequest += 1
  state.active = false
  state.buzzerLocked = false
  state.autoQuestion = null
  autoCorrectAnswer = null
  autoCorrectAnswerText = ''
  autoQuestionExplanation = ''
  autoQuestionValidated = false
  state.users = []
  state.buzzes = []
  for (const session of userSessions.values()) clearTimeout(session.timeout)
  userSessions.clear()
  broadcastAnswerSettings()
  user.emit('event-restarted')
  host.emit('event-restarted')
  board.emit('event-restarted')
}

const markSocketActivity = () => {
  clearTimeout(inactivityTimer)
  inactivityTimer = setTimeout(() => {
    restartEvent('15 minutes of socket inactivity')
    markSocketActivity()
  }, inactivityTimeout)
}

const activateBuzzer = (override) => {
  if (!state.active || override) {
    state.buzzes = [] // reset
    state.buzzerLocked = false
    broadcastAnswerSettings()
    state.active = true
    user.emit('buzzer-activated')
    host.emit('buzzer-activated')
    board.emit('buzzer-activated')
    // io.emit('buzzer-activated')
  }
}

const deactivateBuzzer = (override) => {
  if (state.active || override) {
    state.active = false
    user.emit('buzzer-deactivated')
    host.emit('buzzer-deactivated')
    board.emit('buzzer-deactivated')
    // io.emit('buzzer-deactivated')
  }
}

const validateAnswerChoice = (correctChoice) => {
  if (!state.active || !state.answerOptions.includes(correctChoice) || state.users.length === 0) return
  const pendingBuzzes = state.buzzes.filter(({ answer }) => answer === null)
  if (pendingBuzzes.length !== state.users.length || state.users.some((player) => (
    !pendingBuzzes.some((buzz) => buzz.name === player.name)
  ))) return

  let correctCount = 0
  let incorrectCount = 0
  state.active = false
  state.buzzerLocked = false
  user.emit('buzzer-deactivated')
  host.emit('buzzer-deactivated')
  board.emit('buzzer-deactivated')

  for (const buzz of pendingBuzzes) {
    const player = state.users.find(({ name }) => name === buzz.name)
    if (!player) continue
    const answer = buzz.choice === correctChoice ? 'ok' : 'ko'
    buzz.answer = answer
    if (answer === 'ok') {
      correctCount += 1
      player.score = (Number(player.score) || 0) + answerSettings.points
    } else {
      incorrectCount += 1
      if (answerSettings.aggressive) {
        player.score = Math.max(0, (Number(player.score) || 0) - answerSettings.points)
      }
    }
    const playerSocket = user.sockets.get(buzz.socketId)
    playerSocket?.emit('answer', answer)
    playerSocket?.emit('score-updated', player.score)
  }

  broadcastUsers()
  broadcastBuzzes()
  broadcastAnswerSettings()
  if (correctCount > 0) board.emit('answer-ok')
  else board.emit('answer-ko')
  board.emit('answer-validation-complete', { correctChoice, correctCount })
  if (state.gameMode === 'auto') autoQuestionValidated = true
  host.emit('current-state', state)
  host.emit('answer-validation-complete', {
    correctChoice,
    correctCount,
    answer: state.gameMode === 'auto' ? autoCorrectAnswerText : undefined,
    explanation: state.gameMode === 'auto' ? autoQuestionExplanation : undefined
  })
}

const shuffle = (items) => {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const otherIndex = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[otherIndex]] = [shuffled[otherIndex], shuffled[index]]
  }
  return shuffled
}

const loadAutoQuestion = async () => {
  if (state.active || state.gameMode !== 'auto') return
  autoCorrectAnswerText = ''
  autoQuestionExplanation = ''
  autoQuestionValidated = false
  const requestId = ++autoQuestionRequest
  let category = ''
  let difficulty = ''

  try {
    const sourceName = `${state.autoSource[0].toUpperCase()}${state.autoSource.slice(1)}`
    const fetchQuestion = autoQuestion[`fetch${sourceName}Payload`]
    if (!fetchQuestion) throw new Error(`Source automatique inconnue : ${state.autoSource}.`)
    const fetchedQuestion = await fetchQuestion(autoConfig)
    const { payload, points } = fetchedQuestion
    category = fetchedQuestion.category
    difficulty = fetchedQuestion.difficulty
    if (requestId !== autoQuestionRequest || state.active || state.gameMode !== 'auto') return

    const quiz = Array.isArray(payload?.quizzes)
      ? payload.quizzes.find((item) => (
        typeof item?.question === 'string' &&
        typeof item?.answer === 'string' && item.answer.trim() &&
        Array.isArray(item?.badAnswers) &&
        item.badAnswers.some((answer) => (
          typeof answer === 'string' && answer.trim() &&
          answer.trim().toLocaleLowerCase('fr') !== item.answer.trim().toLocaleLowerCase('fr')
        ))
      ))
      : null
    if (!quiz) throw new Error('Aucune question exploitable reçue du service.')

    const uniqueChoices = new Map()
    for (const answer of [
      quiz.answer.trim(),
      ...quiz.badAnswers
        .filter((answer) => typeof answer === 'string' && answer.trim())
        .map((answer) => answer.trim())
    ]) {
      const key = answer.toLocaleLowerCase('fr')
      if (!uniqueChoices.has(key)) uniqueChoices.set(key, answer)
    }
    const answerValues = [...uniqueChoices.values()]
    const parseNumericAnswer = (answer) => Number(
      answer.trim().replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
    )
    const numericGroup = answerValues.every((answer) => Number.isFinite(parseNumericAnswer(answer)))
    const orderedAnswers = numericGroup
      ? answerValues.sort((answerA, answerB) => parseNumericAnswer(answerA) - parseNumericAnswer(answerB))
      : shuffle(answerValues)
    const choices = orderedAnswers.map((answer, index) => ({
      choice: answerOptionValues[index],
      answer
    }))

    state.gameMode = 'auto'
    state.autoQuestion = {
      question: quiz.question.trim(),
      choices,
      category,
      difficulty,
      points
    }
    autoCorrectAnswerText = quiz.answer.trim()
    autoQuestionExplanation = typeof quiz.explanation === 'string' ? quiz.explanation.trim() : ''
    autoCorrectAnswer = choices.find(({ answer }) => (
      answer.toLocaleLowerCase('fr') === quiz.answer.trim().toLocaleLowerCase('fr')
    ))?.choice || null
    state.answerOptions = choices.map(({ choice }) => choice)
    answerSettings.points = points
    answerSettings.aggressive = false
    user.emit('answer-options-updated', state.answerOptions)
    host.emit('answer-options-updated', state.answerOptions)
    broadcastAnswerSettings()
    activateBuzzer(true)
    host.emit('auto-question-ready', {
      question: state.autoQuestion.question,
      choices,
      category,
      difficulty,
      points
    })
    board.emit('auto-question-meta', { category, difficulty, points, choices })
    host.emit('game-mode-updated', state.gameMode === 'manual' ? 'manual' : state.autoSource)
  } catch (error) {
    if (requestId !== autoQuestionRequest) return
    console.error(`Unable to load automatic quiz question (${category}/${difficulty})`, error)
    host.emit('auto-question-error', error.message || 'Impossible de charger une question.')
  }
}

const broadcastUsers = () => {
  board.emit('users-updated', [...state.users])
}

const expireUserSession = (sessionId, session) => {
  if (userSessions.get(sessionId) !== session || session.socketId) return
  userSessions.delete(sessionId)
  const index = state.users.indexOf(session.user)
  if (index !== -1) {
    state.users.splice(index, 1)
    broadcastUsers()
  }
  const previousBuzzCount = state.buzzes.length
  state.buzzes = state.buzzes.filter((buzz) => buzz.sessionId !== sessionId)
  if (state.buzzes.length !== previousBuzzCount) broadcastBuzzes()
  host.emit('current-state', state)
  broadcastAnswerSettings()
}

const broadcastBuzzes = () => {
  board.emit('buzzes-updated', [...state.buzzes])
}
const resetUserBuzzes = () => {
  state.buzzes = []
  state.buzzerLocked = false
  host.emit('current-state', state)
  if (state.active) {
    board.emit('buzzer-activated')
    user.emit('buzzer-activated')
  } else {
    user.emit('buzzer-deactivated')
  }
  broadcastAnswerSettings()
}

board.on('connection', (socket) => {
  console.log('Board connected', socket.id)
  board.emit('current-state', state)
  socket.emit('answer-settings-updated', { ...answerSettings, locked: answerSettingsLocked() })
  socket.emit('answer-options-updated', state.answerOptions)
})

host.on('connection', (socket) => {
  markSocketActivity()
  console.log('Host connected', socket.id)
  socket.emit('current-state', state)
  if (state.gameMode === 'auto' && autoQuestionValidated) {
    socket.emit('auto-question-result', {
      answer: autoCorrectAnswerText,
      explanation: autoQuestionExplanation
    })
  }
  socket.emit('answer-options-updated', state.answerOptions)
  socket.emit('answer-settings-updated', { ...answerSettings, locked: answerSettingsLocked() })
  socket.emit('game-mode-options', gameModeOptions)
  socket.emit('game-mode-updated', state.gameMode === 'manual' ? 'manual' : state.autoSource)

  socket.on('set-game-mode', (selection) => {
    if (state.active) return
    const mode = selection === 'manual'
      ? 'manual'
      : ['api', 'load', 'ai'].includes(autoConfig[selection]?.type) ? 'auto' : null
    if (!mode) return
    if (mode === state.gameMode && (mode === 'manual' || state.autoSource === selection)) return
    autoQuestionRequest += 1
    state.gameMode = mode
    if (mode === 'auto') state.autoSource = selection
    state.autoQuestion = null
    autoCorrectAnswer = null
    autoCorrectAnswerText = ''
    autoQuestionExplanation = ''
    autoQuestionValidated = false
    board.emit('auto-question-cleared')
    host.emit('auto-question-cleared')
    if (mode === 'manual') {
      state.answerCount = manualAnswerCount
      state.answerOptions = answerOptionValues.slice(0, manualAnswerCount)
      answerSettings.points = manualAnswerPoints
      answerSettings.aggressive = manualAggressiveMode
      user.emit('answer-options-updated', state.answerOptions)
      host.emit('answer-options-updated', state.answerOptions)
      broadcastAnswerSettings()
    }
    host.emit('game-mode-updated', state.gameMode === 'manual' ? 'manual' : state.autoSource)
  })

  socket.on('load-auto-question', () => {
    loadAutoQuestion()
  })

  socket.on('set-answer-points', (points) => {
    if (state.gameMode !== 'manual' || answerSettingsLocked() || ![1, 3, 5].includes(points)) return
    if (answerSettings.points === points) return
    answerSettings.points = points
    manualAnswerPoints = points
    broadcastAnswerSettings()
    resetUserBuzzes()
  })

  socket.on('set-answer-count', (count) => {
    markSocketActivity()
    updateAnswerCount(count)
  })

  socket.on('set-aggressive-mode', (aggressive) => {
    if (state.gameMode !== 'manual' || answerSettingsLocked() || typeof aggressive !== 'boolean') return
    if (answerSettings.aggressive === aggressive) return
    answerSettings.aggressive = aggressive
    manualAggressiveMode = aggressive
    broadcastAnswerSettings()
    resetUserBuzzes()
  })

  socket.on('activate-buzzer', activateBuzzer)
  socket.on('deactivate-buzzer', deactivateBuzzer)

  socket.on('validate-answer-choice', (choice) => {
    markSocketActivity()
    if (state.gameMode === 'manual') validateAnswerChoice(choice)
  })

  socket.on('validate-auto-answer', () => {
    markSocketActivity()
    if (state.gameMode === 'auto' && state.autoQuestion && autoCorrectAnswer) {
      validateAnswerChoice(autoCorrectAnswer)
    }
  })

  socket.on('restart-event', () => {
    markSocketActivity()
    restartEvent()
  })

  socket.on('activate-buzzer', () => markSocketActivity())
  socket.on('deactivate-buzzer', () => markSocketActivity())
})

user.on('connection', (socket) => {
  if (user.sockets.size > maxUsers + 10) {
    socket.disconnect(true)
    return
  }
  socket.on('user-connected', (payload) => {
    const name = typeof payload?.name === 'string' ? payload.name.trim() : ''
    const avatar = payload?.avatar
    if (socket.uname || name.length < 1 || name.length > 32 ||
        /[\u0000-\u001f\u007f<>]/.test(name) || !validAvatars.has(avatar)) {
      socket.emit('user-join-error', 'Nom ou avatar invalide.')
      return
    }
    const requestedSessionId = typeof payload.sessionId === 'string' &&
      /^[A-Za-z0-9_-]{20,128}$/.test(payload.sessionId)
      ? payload.sessionId
      : null
    const sessionId = requestedSessionId || crypto.randomBytes(24).toString('base64url')
    let session = userSessions.get(sessionId)
    if (session && !state.users.includes(session.user)) {
      clearTimeout(session.timeout)
      userSessions.delete(sessionId)
      session = null
    }
    let player = session?.user || null

    if (state.users.some((existingUser) => (
      existingUser !== player && existingUser.name.toLocaleLowerCase() === name.toLocaleLowerCase()
    ))) {
      socket.emit('user-join-error', 'Ce nom est déjà utilisé.')
      return
    }
    if (!player && state.users.length >= maxUsers) {
      socket.emit('user-join-error', 'La partie a atteint sa limite de joueurs.')
      return
    }
    markSocketActivity()
    console.log(`User ${name} connected with avatar ${avatar}`, socket.id)
    if (!session) {
      const newPlayer = { name, avatar, score: 0 }
      player = newPlayer
      session = { user: player, socketId: null, timeout: null }
      state.users.push(player)
      userSessions.set(sessionId, session)
      host.emit('user-joined', { name, avatar })
    } else {
      clearTimeout(session.timeout)
      session.timeout = null
      const previousSocketId = session.socketId
      session.socketId = socket.id
      player.name = name
      player.avatar = avatar
      for (const buzz of state.buzzes) {
        if (buzz.sessionId === sessionId) {
          buzz.socketId = socket.id
          buzz.name = name
        }
      }
      if (previousSocketId && previousSocketId !== socket.id) {
        user.sockets.get(previousSocketId)?.disconnect(true)
      }
    }
    session.socketId = socket.id
    socket.sessionId = sessionId
    broadcastUsers()
    host.emit('current-state', state)
    socket.uname = name
    socket.uavatar = avatar
    socket.emit('user-session', sessionId)
    socket.emit('score-updated', player.score)
    socket.emit('answer-settings-updated', { ...answerSettings, locked: answerSettingsLocked() })
    socket.emit('answer-options-updated', state.answerOptions)
    const existingBuzz = state.buzzes.find((buzz) => buzz.sessionId === sessionId)
    if (existingBuzz) {
      socket.emit('user-buzz-state', {
        choice: existingBuzz.choice,
        answer: existingBuzz.answer,
        active: state.active,
        canChange: state.active && existingBuzz.answer === null && existingBuzz.choiceChanges < 1
      })
      broadcastBuzzes()
    } else if (!state.active) {
      socket.emit('buzzer-deactivated')
    } else if (state.buzzerLocked) {
      socket.emit('buzzer-locked')
    } else {
      socket.emit('buzzer-activated')
    }
  })

  socket.on('user-leave', () => {
    if (!socket.uname || !socket.sessionId) return
    const session = userSessions.get(socket.sessionId)
    if (session) {
      clearTimeout(session.timeout)
      userSessions.delete(socket.sessionId)
      const userIndex = state.users.indexOf(session.user)
      if (userIndex !== -1) state.users.splice(userIndex, 1)
    }

    const previousBuzzCount = state.buzzes.length
    state.buzzes = state.buzzes.filter((buzz) => buzz.sessionId !== socket.sessionId)
    if (state.buzzes.length !== previousBuzzCount) broadcastBuzzes()

    markSocketActivity()
    broadcastUsers()
    host.emit('current-state', state)
    broadcastAnswerSettings()
    socket.emit('user-left')
  })

  socket.on('buzz', (choice, acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {}
    if (!socket.uname || !state.active || !state.answerOptions.includes(choice)) {
      ack({ accepted: false })
      return
    }
    const existingBuzz = state.buzzes.find(({ sessionId }) => sessionId === socket.sessionId)
    if (existingBuzz) {
      if (existingBuzz.answer !== null || existingBuzz.choiceChanges >= 1 || existingBuzz.choice === choice) {
        ack({ accepted: false, choice: existingBuzz.choice })
        return
      }
      existingBuzz.choice = choice
      existingBuzz.choiceChanges = 1
      markSocketActivity()
      broadcastBuzzes()
      ack({ accepted: true, choice, canChange: false })
      socket.emit('user-buzz-state', { choice, answer: null, active: true, canChange: false })
      return
    }
    markSocketActivity()
    const newBuzz = {
      name: socket.uname,
      socketId: socket.id,
      sessionId: socket.sessionId,
      choice,
      choiceChanges: 0,
      answer: null
    }
    const firstRejectedBuzz = state.buzzes.findIndex(({ answer }) => answer === 'ko')
    if (firstRejectedBuzz === -1) {
      state.buzzes.push(newBuzz)
    } else {
      state.buzzes.splice(firstRejectedBuzz, 0, newBuzz)
    }
    broadcastBuzzes()
    host.emit('user-buzzed', socket.uname)
    board.emit('user-buzzed', socket.uname)
    broadcastAnswerSettings()
    ack({ accepted: true, choice, canChange: true })
    // io.emit('user-buzzed', socket.uname)
  })

  socket.on('disconnect', () => {
    const session = socket.sessionId && userSessions.get(socket.sessionId)
    if (session && session.socketId === socket.id) {
      session.socketId = null
      clearTimeout(session.timeout)
      session.timeout = setTimeout(
        () => expireUserSession(socket.sessionId, session),
        userSessionGracePeriod
      )
    }
    host.emit('current-state', state)
    broadcastAnswerSettings()
  })
})

ensureStartupData(autoConfig.loadEntries)
  .then(() => {
    return autoQuestion.resetRecentElements()
  })
  .then(() => {
    markSocketActivity()
    const port = Number(process.env.PORT || 4000)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('PORT doit être un nombre entier entre 1 et 65535.')
    }
    httpServer.listen(port, '0.0.0.0', function() {
      console.log(`Listening at: http://0.0.0.0:${port}`)
    })
  })
  .catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
