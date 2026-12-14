// pm2 definition for the web client, started from its release folder (cwd = __dirname).
// Runtime (server-side) settings live outside the releases in ~/swap.thorchain/.env (SWAP_WEB_ENV_FILE overrides).
const os = require('os')
const path = require('path')
const envFile = process.env.SWAP_WEB_ENV_FILE || path.join(os.homedir(), 'swap.thorchain', '.env')
module.exports = {
  apps: [
    {
      name: 'swap-web',
      script: 'server.js',
      cwd: __dirname,
      node_args: `--env-file=${envFile}`,
      env: { NODE_ENV: 'production', PORT: '3100', HOSTNAME: '127.0.0.1' },
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '768M',
      time: true
    }
  ]
}
