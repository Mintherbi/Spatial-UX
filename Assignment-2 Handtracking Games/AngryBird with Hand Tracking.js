/**
 * =====================================================
 * 새총 게임 - Hand Tracking Game (2 Players)
 * =====================================================
 * 
 * 웹캠을 사용하여 손가락을 추적하는 2인용 새총 게임입니다.
 * 각 플레이어는 엄지와 검지 손가락으로 Pinch하여 새총을 조작하고,
 * 상대방 성의 기물(4개)을 맞춰 없애는 것이 목표입니다.
 * 각 플레이어는 4번의 기회가 주어집니다.
 */

// =====================================================
// CAMERA & HAND TRACKING INITIALIZATION
// =====================================================
let video;
video = globals.createCapture(p, true); // Start webcam capturing video and audio
globals.handtracking.start(video);      // Wire the video capture into handtracking

// =====================================================
// GAME CONSTANTS & CONFIGURATION
// =====================================================

// Projectile & Physics Constants
const SLING_RADIUS = 20;
const SLING_STRENGTH = 0.3;              // pull-to-speed scale
const MAX_DRAG_RADIUS = 150;
const BASE_GRAVITY = 0.16;               // arc baseline

// Game Object Constants
const TARGET_RADIUS = 30;
const CLOUD_COUNT = 5;
const TURNS_PER_PLAYER = 4;

// Castle Constants
const CASTLE_WIDTH = 220;
const CASTLE_HEIGHT = 120;
const CASTLE_TOP_Y = 120;                // nominal baseline (randomized per match)

// Player Slingshot Positions
const SLINGSHOT_POSITIONS = {
  1: { x: () => globals.width * 0.10, y: () => globals.height * 0.85 },
  2: { x: () => globals.width * 0.90, y: () => globals.height * 0.85 }
};

// Hand Tracking Configuration
const PINCH_THRESH = 0.055;              // heuristic threshold for pinch detection

// UI Button Configuration
const BTN = { width: 200, height: 70 };

/**
 * Get the rectangle coordinates for the start button
 * @returns {Object} Button rectangle with x, y, w, h properties
 */
function startBtnRect() { 
  return { 
    x: globals.width/2 - BTN.width/2, 
    y: globals.height/2 + 40, 
    w: BTN.width, 
    h: BTN.height 
  }; 
}

/**
 * Get the rectangle coordinates for the replay button
 * @returns {Object} Button rectangle with x, y, w, h properties
 */
function replayBtnRect() { 
  return { 
    x: globals.width/2 - BTN.width/2, 
    y: globals.height/2 + 60, 
    w: BTN.width, 
    h: BTN.height 
  }; 
}

// =====================================================
// GAME STATE VARIABLES
// =====================================================

// Game Flow State
let gameState = "start";                 // "start" | "playing" | "end"
let currentPlayer = 1;                   // Current player (1 or 2)
let ammo = { 1: TURNS_PER_PLAYER, 2: TURNS_PER_PLAYER };
let scoreHits = { 1: 0, 2: 0 };

// Projectile State
let dragging = false;                    // Is the player currently dragging the slingshot?
let launched = false;                    // Is the projectile currently in flight?
let slingBall = { x: 0, y: 0 };         // Current projectile position
let slingVelocity = { x: 0, y: 0 };     // Current projectile velocity
let gravityThisShot = BASE_GRAVITY;      // Gravity setting for current shot
let launchMillis = 0;                    // Timestamp when projectile was launched

// Environment Objects
let clouds = [];                         // Background cloud animations

// Target & Castle State
let targetsP1 = [];                      // Targets on Player 1's castle (destroyed by Player 2)
let targetsP2 = [];                      // Targets on Player 2's castle (destroyed by Player 1)

// Castle configurations with drift animation properties
let castleLeft = { 
  cx: 0, 
  topY: CASTLE_TOP_Y, 
  driftAmpX: 26, 
  driftAmpY: 10, 
  driftSpeedX: 1.0, 
  driftSpeedY: 0.7, 
  phaseX: 0, 
  phaseY: 0, 
  blocks: [] 
};

let castleRight = { 
  cx: 0, 
  topY: CASTLE_TOP_Y, 
  driftAmpX: 26, 
  driftAmpY: 10, 
  driftSpeedX: 1.0, 
  driftSpeedY: 0.7, 
  phaseX: Math.PI, 
  phaseY: Math.PI/3, 
  blocks: [] 
};


// =====================================================
// MAIN GAME FUNCTIONS - SETUP & DRAW
// =====================================================

/**
 * p5.js setup function - initializes the game canvas and environment
 * Called once when the program starts
 */
p.setup = function () {
  p.createCanvas(globals.width, globals.height);

  // Initialize background clouds
  for (let i = 0; i < CLOUD_COUNT; i++) {
    clouds.push({ 
      x: p.random(globals.width), 
      y: p.random(globals.height / 2), 
      speed: p.random(0.5, 2) 
    });
  }

  // Set up the first match
  randomizeCastlesForNewMatch();
  generateTargets();
  resetBirdToBase();
};

/**
 * p5.js main draw loop - renders the game and handles all game logic
 * Called continuously (typically 60 times per second)
 */
p.draw = function () {
  // 1. Draw Background
  p.background(135, 206, 250); // Sky blue
  updateClouds();
  drawClouds();

  // 2. Draw Game Elements
  drawCastleAndTargets();

  // 3. Get Hand Tracking Data
  let landmarks = null;
  if (globals.handtracking.results.landmarks.length > 0) {
    landmarks = globals.handtracking.results.landmarks[0];
  }

  // 4. Handle Game State
  if (gameState === "start") {
    drawStartScreen();
    if (landmarks && isThumbIndexPinch(landmarks)) {
      const pt = pinchPointCanvasXY(landmarks);
      if (pinchInsideRect(pt, startBtnRect())) startNewMatch();
    }
    return;
  }

  if (gameState === "end") {
    drawEndScreen();
    if (landmarks && isThumbIndexPinch(landmarks)) {
      const pt = pinchPointCanvasXY(landmarks);
      if (pinchInsideRect(pt, replayBtnRect())) startNewMatch();
    }
    return;
  }

  // 5. Gameplay Logic (if gameState is "playing")
  drawHUD();
  handleHandControls(landmarks);
  updateProjectile();

  // 6. Draw Foreground Elements
  if (!launched) {
    drawSlingLine();
  }
  drawBird(slingBall.x, slingBall.y);
};


// =====================================================
// GAMEPLAY HELPER FUNCTIONS
// =====================================================

/**
 * Handle hand tracking input for slingshot controls
 * @param {Array} landmarks - Hand landmark data from MediaPipe
 */
function handleHandControls(landmarks) {
  if (!landmarks) return;

  const pinchIndex = isThumbIndexPinch(landmarks);

  const pt = pinchPointCanvasXY(landmarks);

  if (pinchIndex) {
    // Start or continue dragging the bird
    dragging = true;
    launched = false;
    const constrained = constrainToRadiusAroundBase(pt.x, pt.y, MAX_DRAG_RADIUS);
    slingBall.x = constrained.x;
    slingBall.y = constrained.y;
  } else if (dragging) {
    // Release the pinch to launch the bird
    dragging = false;
    launched = true;

    const base = currentSlingBase();

    // Velocity is opposite the pull vector (standard slingshot physics)
    slingVelocity.x = (base.x - slingBall.x) * SLING_STRENGTH;
    slingVelocity.y = (base.y - slingBall.y) * SLING_STRENGTH;

    // Use standard gravity for projectile motion
    gravityThisShot = BASE_GRAVITY;
    launchMillis = p.millis();
  }

  // Visualize the user's hand pointer
  p.fill(255, 0, 0, 120);
  p.noStroke();
  p.ellipse(pt.x, pt.y, SLING_RADIUS * 1.2);
}

/**
 * Update projectile physics and movement during flight
 */
function updateProjectile() {
  if (!launched) return;

  // Apply gravity and update position
  slingVelocity.y += gravityThisShot;
  slingBall.x += slingVelocity.x;
  slingBall.y += slingVelocity.y;

  // Check for collisions or offscreen
  const result = checkHitAgainstOpponent(); // "hit" | "blocked" | null

  if (result === "blocked" || offscreen(slingBall.x, slingBall.y)) {
    // End the turn if the bird hits a wall or goes off-screen
    ammo[currentPlayer] = Math.max(0, ammo[currentPlayer] - 1);
    switchTurnOrEndIfDone();
  }
  // NOTE: If result is "hit", the projectile continues, allowing for multi-hits.
}


// =====================================================
// GAME STATE MANAGEMENT FUNCTIONS
// =====================================================

/**
 * Initialize a new match with fresh game state
 */
function startNewMatch() {
  ammo = { 1: TURNS_PER_PLAYER, 2: TURNS_PER_PLAYER };
  scoreHits = { 1: 0, 2: 0 };
  currentPlayer = 1;

  randomizeCastlesForNewMatch();
  generateTargets();
  resetBirdToBase();
  gameState = "playing";
}

/**
 * Handle turn switching or end game when a player's turn ends
 */
function switchTurnOrEndIfDone() {
  if (ammo[1] === 0 && ammo[2] === 0) {
    gameState = "end";
    launched = false;
    dragging = false;
    return;
  }

  // Swap players
  currentPlayer = currentPlayer === 1 ? 2 : 1;
  // If the new player is out of ammo, swap back (handles end-game edge cases)
  if (ammo[currentPlayer] === 0) {
    currentPlayer = currentPlayer === 1 ? 2 : 1;
  }

  // Jitter castles for variety each turn
  jitterCastlesSlightlyEachTurn();
  resetBirdToBase();
}

/**
 * Reset projectile to the current player's slingshot base position
 */
function resetBirdToBase() {
  const base = currentSlingBase();
  slingBall.x = base.x;
  slingBall.y = base.y;
  slingVelocity.x = 0;
  slingVelocity.y = 0;
  launched = false;
  dragging = false;
}


// =====================================================
// CASTLE & TARGET MANAGEMENT FUNCTIONS
// =====================================================

/**
 * Randomize castle positions and properties for a new match
 */
function randomizeCastlesForNewMatch() {
  // Randomize positions and drift patterns for replayability
  const setupCastle = (castle, baseCx) => {
    castle.cx = baseCx + p.random(-80, 80);
    castle.topY = CASTLE_TOP_Y + p.random(-30, 40);
    castle.phaseX = p.random(0, Math.PI * 2);
    castle.phaseY = p.random(0, Math.PI * 2);
    castle.driftAmpX = 26 + p.random(-4, 6);
    castle.driftAmpY = 10 + p.random(-2, 3);
    castle.driftSpeedX = 1.0 + p.random(-0.15, 0.15);
    castle.driftSpeedY = 0.7 + p.random(-0.12, 0.12);
    castle.blocks = makeCastleBlocks(castle);
  };

  setupCastle(castleLeft, globals.width * 0.20);
  setupCastle(castleRight, globals.width * 0.80);
}

/**
 * Apply small random changes to castle positions each turn for variety
 */
function jitterCastlesSlightlyEachTurn() {
  const jx = () => p.random(-10, 10);
  const jy = () => p.random(-6, 6);
  castleLeft.cx += jx();
  castleLeft.topY += jy();
  castleRight.cx += jx();
  castleRight.topY += jy();

  // Occasionally regenerate wall blocks
  if (Math.random() < 0.5) {
    castleLeft.blocks = makeCastleBlocks(castleLeft);
    castleRight.blocks = makeCastleBlocks(castleRight);
  }
}

/**
 * Generate target objects for both players' castles
 */
function generateTargets() {
  // Generate 4 targets relative to each castle's center
  const count = 4;
  const spacing = CASTLE_WIDTH / (count + 1);

  targetsP1 = [];
  targetsP2 = [];
  for (let i = 1; i <= count; i++) {
    const offset = -CASTLE_WIDTH / 2 + spacing * i;
    targetsP1.push({ ox: offset, oy: -20, alive: true }); // relative to left castle
    targetsP2.push({ ox: offset, oy: -20, alive: true }); // relative to right castle
  }
}

/**
 * Create defensive wall blocks for a castle
 * @param {Object} castle - Castle object to create blocks for
 * @returns {Array} Array of block objects with x, y, w, h properties
 */
function makeCastleBlocks(castle) {
  // Create 1 or 2 rectangular wall blocks on top of the castle
  const blocks = [];
  const count = Math.random() < 0.6 ? 2 : 1;
  for (let i = 0; i < count; i++) {
    const bw = p.random(26, 38);
    const bh = p.random(48, 78);
    const bx = castle.cx + p.random(-CASTLE_WIDTH * 0.32, CASTLE_WIDTH * 0.32) - bw / 2;
    const by = castle.topY - 10 - bh;
    blocks.push({ x: bx, y: by, w: bw, h: bh });
  }
  return blocks;
}

// =====================================================
// COLLISION DETECTION FUNCTIONS
// =====================================================

/**
 * Check if the projectile hits any targets or walls on the opponent's side
 * @returns {string|null} "hit" if target hit, "blocked" if wall hit, null if no collision
 */
function checkHitAgainstOpponent() {
  const t = p.millis() / 1000;
  const targets = activeOpponentTargets();
  const castle = activeOpponentCastle();
  const cx = castleDriftX(castle, t);
  const cy = castleDriftY(castle, t);

  // Check for collision with wall blocks (ends the shot)
  const blocks = castle.blocks.map(b => ({
    x: b.x + (cx - castle.cx),
    y: b.y + (cy - castle.topY),
    w: b.w,
    h: b.h
  }));
  for (const block of blocks) {
    if (pointRectCollide(slingBall.x, slingBall.y, block.x, block.y, block.w, block.h)) {
      return "blocked";
    }
  }

  // Check for collision with targets (does not end the shot)
  for (const target of targets) {
    if (!target.alive) continue;

    const tx = cx + target.ox;
    const ty = cy + target.oy;
    const dx = slingBall.x - tx;
    const dy = slingBall.y - ty;
    const d = Math.sqrt(dx * dx + dy * dy);

    if (d < (SLING_RADIUS + TARGET_RADIUS)) {
      target.alive = false;
      scoreHits[currentPlayer] += 1;
      return "hit";
    }
  }
  return null;
}

// =====================================================
// DRAWING FUNCTIONS - GAME OBJECTS
// =====================================================

/**
 * Draw both castles and their targets with drift animation
 */
function drawCastleAndTargets() {
  const t = p.millis() / 1000;

  // Helper to draw a single castle with its components
  const drawCastle = (castle, targets, targetColor) => {
    const cx = castleDriftX(castle, t);
    const cy = castleDriftY(castle, t);
    const x = cx - CASTLE_WIDTH / 2;
    const y = cy;

    // Main body
    p.noStroke();
    p.fill(180);
    p.rect(x, y, CASTLE_WIDTH, CASTLE_HEIGHT);

    // Crenellations (castle battlements)
    p.fill(200);
    const crenSize = 20;
    for (let i = 0; i < CASTLE_WIDTH; i += crenSize * 1.2) {
      p.rect(x + i, y - 10, crenSize, 10);
    }

    // Wall blocks
    p.fill(140);
    castle.blocks.forEach(b => {
      p.rect(b.x + (cx - castle.cx), b.y + (cy - castle.topY), b.w, b.h);
    });

    // Targets on top
    drawTargets(targets, castle, targetColor, t);
  };

  drawCastle(castleLeft, targetsP1, [0, 255, 0]);
  drawCastle(castleRight, targetsP2, [0, 255, 0]);
}

/**
 * Draw target figures on a castle
 * @param {Array} list - Array of target objects
 * @param {Object} castle - Castle object the targets belong to
 * @param {Array} color - RGB color array for the targets
 * @param {number} t - Current time for animation
 */
function drawTargets(list, castle, color, t) {
  const cx = castleDriftX(castle, t);
  const cy = castleDriftY(castle, t);

  list.forEach(tg => {
    if (!tg.alive) return;
    const tx = cx + tg.ox;
    const ty = cy + tg.oy;

    // Head
    p.fill(color[0], color[1], color[2]);
    p.ellipse(tx, ty, TARGET_RADIUS * 2);

    // Body (stick figure)
    p.stroke(color[0] * 0.0, color[1] * 0.5, color[2] * 0.0);
    p.line(tx, ty + TARGET_RADIUS, tx, ty + TARGET_RADIUS + 18); // Torso
    p.line(tx, ty + TARGET_RADIUS + 8, tx - 8, ty + TARGET_RADIUS + 16); // Left Arm
    p.line(tx, ty + TARGET_RADIUS + 8, tx + 8, ty + TARGET_RADIUS + 16); // Right Arm
    p.noStroke();
  });
}

/**
 * Draw the projectile bird
 * @param {number} x - X position
 * @param {number} y - Y position
 */
function drawBird(x, y) {
  p.noStroke();
  // Standard orange bird color
  p.fill(255, 165, 0);
  p.ellipse(x, y, SLING_RADIUS * 2);

  // Beak
  p.fill(255, 140, 0);
  p.triangle(x + 10, y - 5, x + 20, y, x + 10, y + 5);

  // Eye
  p.fill(255);
  p.ellipse(x - 7, y - 5, 5, 5);
  p.fill(0);
  p.ellipse(x - 7, y - 5, 2, 2);
}

/**
 * Draw the slingshot line when aiming
 */
function drawSlingLine() {
  const base = currentSlingBase();
  p.stroke(255);
  p.line(base.x, base.y, slingBall.x, slingBall.y);
}


// =====================================================
// UI & HUD DRAWING FUNCTIONS
// =====================================================

/**
 * Draw the start screen with instructions and start button
 */
function drawStartScreen() {
  p.fill(255);
  p.textAlign(p.CENTER, p.CENTER);

  p.textSize(30);
  p.text("새총 게임 (2인용)", globals.width / 2, globals.height / 2 - 140);

  p.textSize(18);
  p.text(
    "웹캠을 사용하여 손가락을 추적합니다.\n엄지와 검지 손가락으로 Pinch하여 조작하세요.\n\n각 플레이어는 4번의 기회가 주어집니다.\n상대방 성의 기물을 맞춰 없애세요!\n\nPinch로 당기고 놓으면 새총이 발사됩니다.",
    globals.width / 2, globals.height / 2 - 40
  );

  const r = startBtnRect();
  p.noStroke();
  p.fill(0, 120);
  p.rect(r.x, r.y, r.w, r.h, 12);
  p.fill(255);
  p.textSize(22);
  p.text("게임 시작", r.x + r.w / 2, r.y + r.h / 2);
}

/**
 * Draw the end game screen with results and replay button
 */
function drawEndScreen() {
  const p1Left = remainingObjectsFor(1);
  const p2Left = remainingObjectsFor(2);
  let result;
  if (p1Left > p2Left) result = "플레이어 1 승리!";
  else if (p2Left > p1Left) result = "플레이어 2 승리!";
  else result = "무승부!";

  p.fill(255);
  p.textAlign(p.CENTER, p.CENTER);

  p.textSize(36);
  p.text("축하합니다!", globals.width / 2, globals.height / 2 - 120);
  p.textSize(28);
  p.text(result, globals.width / 2, globals.height / 2 - 70);

  p.textSize(18);
  p.text(`P1 남은 기물: ${p1Left}   |   P2 남은 기물: ${p2Left}`, globals.width / 2, globals.height / 2 - 30);

  const r = replayBtnRect();
  p.noStroke();
  p.fill(0, 120);
  p.rect(r.x, r.y, r.w, r.h, 12);
  p.fill(255);
  p.textSize(22);
  p.text("다시 하기", r.x + r.w / 2, r.y + r.h / 2);
}

/**
 * Draw the in-game HUD showing player stats and controls
 */
function drawHUD() {
  p.noStroke();
  p.fill(255);

  // Turn indicator
  p.textSize(20);
  p.textAlign(p.CENTER, p.TOP);
  p.text(`플레이어 ${currentPlayer}의 차례`, globals.width / 2, 10);

  // Ammo and remaining targets
  p.textSize(18);
  p.textAlign(p.LEFT, p.TOP);
  p.text(`P1 남은 기회: ${ammo[1]}`, 20, 20);
  p.text(`P1 남은 기물: ${remainingObjectsFor(1)}`, 20, 45);

  p.textAlign(p.RIGHT, p.TOP);
  p.text(`P2 남은 기회: ${ammo[2]}`, globals.width - 20, 20);
  p.text(`P2 남은 기물: ${remainingObjectsFor(2)}`, globals.width - 20, 45);

  // On-screen control guide
  const panelX = 16, panelY = 92, panelW = 400, panelH = 45;
  p.fill(0, 130);
  p.noStroke();
  p.rect(panelX, panelY, panelW, panelH, 10);
  p.fill(255);
  p.textSize(14);
  p.textAlign(p.LEFT, p.TOP);
  p.text(
    "조작법: 엄지와 검지로 Pinch하여 당기고 놓으면 새총이 발사됩니다.",
    panelX + 10, panelY + 8
  );
}


// =====================================================
// UTILITY & HELPER FUNCTIONS
// =====================================================

// --- Hand Gesture Detection ---
/**
 * Calculate distance between two hand landmarks
 * @param {Object} a - First landmark with x, y properties
 * @param {Object} b - Second landmark with x, y properties
 * @returns {number} Distance between landmarks
 */
function pinchDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Check if thumb and index finger are pinched together
 * @param {Array} landmarks - Hand landmark array
 * @returns {boolean} True if pinch detected
 */
function isThumbIndexPinch(landmarks) { 
  return pinchDistance(landmarks[4], landmarks[8]) < PINCH_THRESH; 
}

/**
 * Check if thumb and middle finger are pinched together
 * @param {Array} landmarks - Hand landmark array
 * @returns {boolean} True if pinch detected
 */
function isThumbMiddlePinch(landmarks) { 
  return pinchDistance(landmarks[4], landmarks[12]) < PINCH_THRESH; 
}

// --- Coordinate & Position Functions ---
/**
 * Mirror X coordinate for hand tracking (camera is mirrored)
 * @param {number} x - Original X coordinate
 * @returns {number} Mirrored X coordinate
 */
function mirrorX(x) { 
  return globals.width - x; 
}

/**
 * Get the current player's slingshot base position
 * @returns {Object} Position object with x, y properties
 */
function currentSlingBase() {
  return {
    x: SLINGSHOT_POSITIONS[currentPlayer].x(),
    y: SLINGSHOT_POSITIONS[currentPlayer].y()
  };
}

/**
 * Constrain a point to stay within a radius around the slingshot base
 * @param {number} x - Target X coordinate
 * @param {number} y - Target Y coordinate
 * @param {number} radius - Maximum allowed radius
 * @returns {Object} Constrained position with x, y properties
 */
function constrainToRadiusAroundBase(x, y, radius) {
  const base = currentSlingBase();
  const dx = x - base.x;
  const dy = y - base.y;
  const dist = Math.sqrt(dx * dx + dy * dy);

  if (dist > radius) {
    const angle = Math.atan2(dy, dx);
    return {
      x: base.x + Math.cos(angle) * radius,
      y: base.y + Math.sin(angle) * radius
    };
  }
  return { x, y };
}

/**
 * Calculate castle's X position with drift animation
 * @param {Object} castle - Castle object
 * @param {number} t - Current time in seconds
 * @returns {number} X position with drift applied
 */
function castleDriftX(castle, t) {
  return castle.cx + Math.sin(castle.phaseX + t * castle.driftSpeedX) * castle.driftAmpX;
}

/**
 * Calculate castle's Y position with drift animation
 * @param {Object} castle - Castle object
 * @param {number} t - Current time in seconds
 * @returns {number} Y position with drift applied
 */
function castleDriftY(castle, t) {
  return castle.topY + Math.sin(castle.phaseY + t * castle.driftSpeedY) * castle.driftAmpY;
}

// --- Game Logic Helpers ---
/**
 * Check if a point is off the screen
 * @param {number} x - X coordinate
 * @param {number} y - Y coordinate
 * @returns {boolean} True if point is outside screen bounds
 */
function offscreen(x, y) {
  return x < -50 || x > globals.width + 50 || y < -50 || y > globals.height + 50;
}

/**
 * Get the opponent's target list for the current player
 * @returns {Array} Array of target objects
 */
function activeOpponentTargets() { 
  return currentPlayer === 1 ? targetsP2 : targetsP1; 
}

/**
 * Get the opponent's castle for the current player
 * @returns {Object} Castle object
 */
function activeOpponentCastle() { 
  return currentPlayer === 1 ? castleRight : castleLeft; 
}

/**
 * Count remaining alive targets for a specific player
 * @param {number} player - Player number (1 or 2)
 * @returns {number} Number of remaining targets
 */
function remainingObjectsFor(player) {
  const list = player === 1 ? targetsP1 : targetsP2;
  return list.reduce((acc, t) => acc + (t.alive ? 1 : 0), 0);
}

/**
 * Get the pinch point in canvas coordinates
 * @param {Array} landmarks - Hand landmark array
 * @returns {Object} Position object with x, y properties
 */
function pinchPointCanvasXY(landmarks) {
  const ix = mirrorX(landmarks[8].x * globals.width);
  const iy = landmarks[8].y * globals.height;
  return { x: ix, y: iy };
}

/**
 * Check if a point collides with a rectangle
 * @param {number} px - Point X coordinate
 * @param {number} py - Point Y coordinate
 * @param {number} rx - Rectangle X coordinate
 * @param {number} ry - Rectangle Y coordinate
 * @param {number} rw - Rectangle width
 * @param {number} rh - Rectangle height
 * @returns {boolean} True if collision detected
 */
function pointRectCollide(px, py, rx, ry, rw, rh) {
  return px >= rx && px <= rx + rw && py >= ry && py <= ry + rh;
}

/**
 * Check if a pinch point is inside a UI button rectangle
 * @param {Object} pt - Point with x, y properties
 * @param {Object} rect - Rectangle with x, y, w, h properties
 * @returns {boolean} True if point is inside rectangle
 */
function pinchInsideRect(pt, rect) {
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

// --- Background Animation Functions ---
/**
 * Update cloud positions for scrolling background effect
 */
function updateClouds() {
  clouds.forEach(cloud => {
    cloud.x += cloud.speed;
    if (cloud.x > globals.width + 100) {
      cloud.x = -100;
      cloud.y = p.random(globals.height / 2);
      cloud.speed = p.random(0.5, 2);
    }
  });
}

/**
 * Draw animated background clouds
 */
function drawClouds() {
  p.fill(255);
  p.noStroke();
  clouds.forEach(cloud => {
    p.ellipse(cloud.x, cloud.y, 50, 30);
    p.ellipse(cloud.x + 20, cloud.y + 10, 40, 20);
    p.ellipse(cloud.x - 20, cloud.y + 10, 40, 20);
  });
}

// =====================================================
// MOUSE INTERACTIONS (for debugging/testing)
// =====================================================

/**
 * Handle mouse clicks for button interactions (fallback for testing)
 */
p.mousePressed = function () {
  const checkButtonClick = (state, rect, action) => {
    if (gameState === state) {
      if (p.mouseX >= rect.x && p.mouseX <= rect.x + rect.w && 
          p.mouseY >= rect.y && p.mouseY <= rect.y + rect.h) {
        action();
      }
    }
  };

  checkButtonClick("start", startBtnRect(), startNewMatch);
  checkButtonClick("end", replayBtnRect(), startNewMatch);
};