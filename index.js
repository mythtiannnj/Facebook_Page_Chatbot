const express = require('express');
const { readFile, watch } = require('fs/promises');
const { join } = require('path');
const { handleMessage } = require('./handles/handleMessage');
const { handlePostback } = require('./handles/handlePostback');

const app = express();
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'pagebot';
const COMMANDS_PATH = join(__dirname, 'commands');
const GRAPH_API = 'https://graph.facebook.com/v23.0/me';
const PORT = process.env.PORT || 3000;
const TOKEN_PATH = process.env.TOKEN_PATH || join(__dirname, 'token.txt');

let PAGE_ACCESS_TOKEN;

app.use(express.json({ limit: '10mb' }));

const loadToken = async () => {
  PAGE_ACCESS_TOKEN = (await readFile(TOKEN_PATH, 'utf8')).trim();
  if (!PAGE_ACCESS_TOKEN) throw new Error('Empty access token');
};

const apiCall = async (endpoint, data) => {
  const url = `${GRAPH_API}${endpoint}?access_token=${encodeURIComponent(PAGE_ACCESS_TOKEN)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`API Error ${response.status}: ${body}`);
  }
  return response.json();
};

const clearMenu = async () => {
  try {
    await fetch(
      `${GRAPH_API}/messenger_profile?access_token=${encodeURIComponent(PAGE_ACCESS_TOKEN)}&fields=persistent_menu,get_started`,
      { method: 'DELETE' }
    );
  } catch (e) {
    console.warn('Menu clear warning:', e.message);
  }
};

const setupMenu = async () => {
  try {
    await clearMenu();

    const menuItems = [{
      type: 'postback',
      title: 'Help',
      payload: 'CMD_HELP'
    }];

    await apiCall('/messenger_profile', {
      get_started: { payload: 'GET_STARTED' },
      persistent_menu: [{
        locale: 'default',
        composer_input_disabled: false,
        call_to_actions: menuItems
      }]
    });

    console.log('✅ Menu set to Help only');
  } catch (e) {
    console.error('❌ Menu setup failed:', e.message);
  }
};

// Debounce watcher to avoid rapid re-triggers
let watchTimer = null;
const debouncedSetupMenu = () => {
  clearTimeout(watchTimer);
  watchTimer = setTimeout(setupMenu, 500);
};

const startWatcher = async () => {
  try {
    const watcher = watch(COMMANDS_PATH);
    for await (const { eventType, filename } of watcher) {
      if (eventType === 'change' && filename?.endsWith('.js')) {
        debouncedSetupMenu();
      }
    }
  } catch (e) {
    console.error('Watcher error:', e.message);
  }
};

app.get('/webhook', (req, res) => {
  const {
    'hub.mode': mode,
    'hub.verify_token': token,
    'hub.challenge': challenge
  } = req.query;

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('✅ Webhook verified');
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

app.post('/webhook', async (req, res) => {
  if (req.body.object !== 'page') return res.sendStatus(404);

  // Respond immediately, process events asynchronously
  res.status(200).send('EVENT_RECEIVED');

  const events = (req.body.entry || []).flatMap(entry => entry.messaging || []);

  await Promise.all(events.map(async event => {
    try {
      if (event.message) {
        await handleMessage(event, PAGE_ACCESS_TOKEN);
      } else if (event.postback) {
        await handlePostback(event, PAGE_ACCESS_TOKEN);
      }
    } catch (e) {
      console.error('Handler error:', e);
    }
  }));
});

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

const start = async () => {
  try {
    await loadToken();

    app.listen(PORT, () => {
      console.log(`🚀 Server running on port ${PORT}`);
      setupMenu();
      startWatcher();
    });
  } catch (e) {
    console.error('Startup failed:', e.message);
    process.exit(1);
  }
};

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  process.exit(0);
});
process.on('SIGTERM', () => {
  console.log('\nShutting down...');
  process.exit(0);
});

start();