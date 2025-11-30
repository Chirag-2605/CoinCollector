const WebSocket = require('ws');

const PORT = 8080;
const TICK_RATE = 60; // Server updates 60 times per second
const COIN_SPAWN_INTERVAL = 3000; // 3 seconds
const MAP_SIZE = 800;
const PLAYER_SIZE = 30;
const COIN_SIZE = 20;
const PLAYER_SPEED = 200; // pixels per second
const SIMULATED_LATENCY = 200; // ms

class GameServer {
  constructor() {
    this.wss = new WebSocket.Server({ port: PORT });
    this.players = new Map();
    this.coins = new Map();
    this.nextPlayerId = 1;
    this.nextCoinId = 1;
    this.gameStarted = false;
    this.lastUpdate = Date.now();
    
    this.wss.on('connection', (ws) => this.handleConnection(ws));
    
    // Start game loop
    setInterval(() => this.update(), 1000 / TICK_RATE);
    
    // Spawn coins periodically
    setInterval(() => this.spawnCoin(), COIN_SPAWN_INTERVAL);
    
    console.log(`Game server listening on port ${PORT}`);
  }
  
  handleConnection(ws) {
    const playerId = this.nextPlayerId++;
    const colors = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#FFA07A'];
    
    const player = {
      id: playerId,
      ws: ws,
      x: Math.random() * (MAP_SIZE - PLAYER_SIZE),
      y: Math.random() * (MAP_SIZE - PLAYER_SIZE),
      vx: 0,
      vy: 0,
      score: 0,
      color: colors[(playerId - 1) % colors.length]
    };
    
    this.players.set(playerId, player);
    console.log(`Player ${playerId} connected (${this.players.size} total)`);
    
    // Send initial state to new player with simulated latency
    setTimeout(() => {
      this.sendToPlayer(player, {
        type: 'init',
        playerId: playerId,
        player: this.serializePlayer(player),
        players: Array.from(this.players.values()).map(p => this.serializePlayer(p)),
        coins: Array.from(this.coins.values())
      });
    }, SIMULATED_LATENCY);
    
    // Notify other players
    this.broadcastExcept(playerId, {
      type: 'playerJoined',
      player: this.serializePlayer(player)
    });
    
    // Auto-start game when any player connects (supports single player)
    if (this.players.size >= 1 && !this.gameStarted) {
      this.gameStarted = true;
      this.spawnCoin();
      console.log(`Game started with ${this.players.size} player(s)`);
    }
    
    ws.on('message', (data) => this.handleMessage(playerId, data));
    
    ws.on('close', () => {
      this.players.delete(playerId);
      console.log(`Player ${playerId} disconnected`);
      this.broadcast({
        type: 'playerLeft',
        playerId: playerId
      });
    });
  }
  
  handleMessage(playerId, data) {
    // Simulate latency on incoming messages
    setTimeout(() => {
      try {
        const msg = JSON.parse(data);
        const player = this.players.get(playerId);
        
        if (!player) return;
        
        if (msg.type === 'input') {
          // Update player velocity based on input
          player.vx = msg.input.x * PLAYER_SPEED;
          player.vy = msg.input.y * PLAYER_SPEED;
        }
      } catch (e) {
        console.error('Error parsing message:', e);
      }
    }, SIMULATED_LATENCY);
  }
  
  update() {
    const now = Date.now();
    const dt = (now - this.lastUpdate) / 1000; // delta time in seconds
    this.lastUpdate = now;
    
    if (!this.gameStarted) return;
    
    // Update player positions
    for (const player of this.players.values()) {
      player.x += player.vx * dt;
      player.y += player.vy * dt;
      
      // Clamp to map bounds
      player.x = Math.max(0, Math.min(MAP_SIZE - PLAYER_SIZE, player.x));
      player.y = Math.max(0, Math.min(MAP_SIZE - PLAYER_SIZE, player.y));
    }
    
    // Check coin collisions (server authority)
    for (const coin of this.coins.values()) {
      for (const player of this.players.values()) {
        if (this.checkCollision(player, coin)) {
          player.score++;
          this.coins.delete(coin.id);
          
          // Broadcast coin collected
          this.broadcast({
            type: 'coinCollected',
            coinId: coin.id,
            playerId: player.id,
            score: player.score
          });
          
          console.log(`Player ${player.id} collected coin ${coin.id} (score: ${player.score})`);
          break;
        }
      }
    }
    
    // Broadcast game state to all players with simulated latency
    const state = {
      type: 'state',
      timestamp: now,
      players: Array.from(this.players.values()).map(p => this.serializePlayer(p)),
      coins: Array.from(this.coins.values())
    };
    
    this.broadcast(state);
  }
  
  checkCollision(player, coin) {
    const px = player.x + PLAYER_SIZE / 2;
    const py = player.y + PLAYER_SIZE / 2;
    const cx = coin.x + COIN_SIZE / 2;
    const cy = coin.y + COIN_SIZE / 2;
    
    const distance = Math.sqrt((px - cx) ** 2 + (py - cy) ** 2);
    return distance < (PLAYER_SIZE / 2 + COIN_SIZE / 2);
  }
  
  spawnCoin() {
    if (!this.gameStarted) return;
    
    const coin = {
      id: this.nextCoinId++,
      x: Math.random() * (MAP_SIZE - COIN_SIZE),
      y: Math.random() * (MAP_SIZE - COIN_SIZE)
    };
    
    this.coins.set(coin.id, coin);
    console.log(`Spawned coin ${coin.id} at (${coin.x.toFixed(0)}, ${coin.y.toFixed(0)})`);
    
    this.broadcast({
      type: 'coinSpawned',
      coin: coin
    });
  }
  
  serializePlayer(player) {
    return {
      id: player.id,
      x: player.x,
      y: player.y,
      score: player.score,
      color: player.color
    };
  }
  
  sendToPlayer(player, data) {
    if (player.ws.readyState === WebSocket.OPEN) {
      setTimeout(() => {
        player.ws.send(JSON.stringify(data));
      }, SIMULATED_LATENCY);
    }
  }
  
  broadcast(data) {
    const msg = JSON.stringify(data);
    for (const player of this.players.values()) {
      if (player.ws.readyState === WebSocket.OPEN) {
        setTimeout(() => {
          player.ws.send(msg);
        }, SIMULATED_LATENCY);
      }
    }
  }
  
  broadcastExcept(excludeId, data) {
    const msg = JSON.stringify(data);
    for (const player of this.players.values()) {
      if (player.id !== excludeId && player.ws.readyState === WebSocket.OPEN) {
        setTimeout(() => {
          player.ws.send(msg);
        }, SIMULATED_LATENCY);
      }
    }
  }
}

new GameServer();