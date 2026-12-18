const needle = require('needle');

const source = 'https://undercards.net/gameUpdates.jsp';

function proxyAgent() {
  const proxy = process.env.ALL_PROXY;
  if (!proxy) return undefined;
  const { SocksProxyAgent } = require('socks-proxy-agent');
  return new SocksProxyAgent(proxy);
}

function parseTitle(html) {
  const match = `${html}`.match(/<h2[^>]*>([^<]+)<\/h2>/i);
  if (!match) return undefined;
  return match[1].replace(/\s+/g, ' ').trim() || undefined;
}

async function fetchPatchTitle(from = source) {
  try {
    const { statusCode, body } = await needle('get', from, { agent: proxyAgent() });
    if (statusCode !== 200) throw new Error(`Status ${statusCode}`);
    const title = parseTitle(body);
    if (!title) throw new Error('No title found');
    return title;
  } catch (e) {
    console.warn('::warning::Game update title not loaded:', e.message);
    return undefined;
  }
}

module.exports = {
  fetchPatchTitle,
  parseTitle,
};
