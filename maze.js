// 迷宫生成：递归回溯法生成完美迷宫（生成树，任意两格连通）
// 网格尺寸 G = 2N+1，奇数坐标为房间，偶数坐标为墙
// 动态墙：在"两个房间之间的封闭隔墙"中挑选——打开它只会增加环路，
// 关闭它只会回到原始生成树，因此无论如何变化，出口永远可达、角色永远不会被困死。

export const N = 13;          // 房间数 N x N
export const G = 2 * N + 1;   // 网格尺寸
export const CS = 4;          // 每格世界尺寸（米）
export const WALL_H = 3.2;    // 墙高

export const idx = (x, y) => y * G + x;
export const gridToWorld = (g) => (g - N) * CS;
export const worldToGrid = (w) => Math.floor(w / CS + N + 0.5);

export function cellToGrid(cx, cy) { return [2 * cx + 1, 2 * cy + 1]; }

export function genMaze() {
  const grid = new Uint8Array(G * G).fill(1); // 1=墙
  const seen = new Uint8Array(N * N);
  const stack = [[0, 0]];
  seen[0] = 1;
  grid[idx(1, 1)] = 0;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const opts = [];
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx >= 0 && nx < N && ny >= 0 && ny < N && !seen[ny * N + nx]) opts.push([nx, ny, dx, dy]);
    }
    if (!opts.length) { stack.pop(); continue; }
    const [nx, ny, dx, dy] = opts[(Math.random() * opts.length) | 0];
    seen[ny * N + nx] = 1;
    // 打开房间与隔墙
    grid[idx(2 * nx + 1, 2 * ny + 1)] = 0;
    grid[idx(2 * cx + 1 + dx, 2 * cy + 1 + dy)] = 0;
    stack.push([nx, ny]);
  }
  // 收集候选动态墙：实体墙，且恰好夹在两个房间之间（x,y 一奇一偶）
  const candidates = [];
  for (let y = 1; y < G - 1; y++) {
    for (let x = 1; x < G - 1; x++) {
      if (!grid[idx(x, y)]) continue;
      const edgeWall = (x % 2 === 0) !== (y % 2 === 0);
      if (edgeWall) candidates.push(idx(x, y));
    }
  }
  return { grid, candidates };
}
