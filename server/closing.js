// Keep data exports and compatibility endpoints for older clients.
export function installClosing(api, { db, requireUser, requireAdmin, hooks }) {
  const D = db.data;
  if (D.settings?.closing?.on) {
    D.settings.closing.on = false;
    db.save();
  }
  const disabled = (req, res) => res.json({ on: false, info: null });
  api.get('/admin/closing', requireAdmin, disabled);
  api.post('/admin/closing', requireAdmin, disabled);

  // ---------------------------------------------------------------- my data
  const file = (res, name, data) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(JSON.stringify(data, null, 1));
  };
  const itemView = (id) => { const it = D.items[id]; return it ? { id: it.id, name: it.name, type: it.type, data: it.data } : { id, name: '(deleted item)' }; };
  const name = (id) => (D.users[id] ? D.users[id].username : `#${id}`);
  const placesOf = (g) => {
    const out = { [g.id]: db.readPlace(g.id) };
    for (const p of Object.values(D.places || {})) if (p.gameId === g.id) out[p.id] = { name: p.name, place: db.readPlace(p.id) };
    return out;
  };
  api.get('/me/export', requireUser, (req, res) => {
    const u = req.user;
    const games = Object.values(D.games).filter((g) => g.creatorId === u.id);
    file(res, `robis-${u.username}-data.json`, {
      about: 'Your data from Robis. Your games are in "games" with their places (you can open the place JSON in a Robis Studio).',
      exported: new Date().toISOString(),
      account: {
        id: u.id, username: u.username, created: u.created ? new Date(u.created).toISOString() : null, robits: u.robits || 0,
        premium: u.membership || 'None', premiumUntil: u.membershipUntil ? new Date(u.membershipUntil).toISOString() : null,
        level: hooks.levelOf ? hooks.levelOf(u) : null, xp: u.xp || 0, blurb: u.blurb || '', status: u.status || '', candy: u.candy || 0,
        oldNames: u.oldNames || [], flags: u.flags || {},
      },
      avatar: u.avatar || null,
      outfits: u.outfits || [],
      inventory: (D.inventory[u.id] || []).map(itemView),
      wishlist: (u.wishlist || []).map(itemView),
      friends: (D.friends[u.id] || []).map(name),
      favorites: (D.favorites[u.id] || []).map((id) => (D.games[id] ? D.games[id].name : `#${id}`)),
      groups: Object.values(D.groups || {}).filter((gr) => gr.ownerId === u.id || (gr.members && gr.members[u.id])).map((gr) => ({ id: gr.id, name: gr.name, owner: gr.ownerId === u.id, role: gr.members ? gr.members[u.id] || null : null })),
      messages: (D.messages || []).filter((m) => m.to === u.id || m.from === u.id).slice(-1000)
        .map((m) => ({ from: name(m.from), to: name(m.to), subject: m.subject, body: m.body, sent: new Date(m.created).toISOString() })),
      transactions: (D.transactions || []).filter((t) => t.userId === u.id).map((t) => ({ amount: t.amount, desc: t.desc, time: new Date(t.time).toISOString() })),
      trades: (D.trades || []).filter((t) => t.from === u.id || t.to === u.id)
        .map((t) => ({ with: name(t.from === u.id ? t.to : t.from), gave: (t.from === u.id ? t.give : t.get).map(itemView), got: (t.from === u.id ? t.get : t.give).map(itemView), status: t.status })),
      games: games.map((g) => ({ id: g.id, name: g.name, description: g.description, visits: g.visits || 0, created: g.created ? new Date(g.created).toISOString() : null, places: placesOf(g) })),
    });
  });

  // ---------------------------------------------------------------- a full backup (admins)
  api.get('/admin/export', requireAdmin, (req, res) => {
    const data = { ...D, sessions: undefined };
    // no secrets in the file (bot tokens, Discord secret)
    if (data.settings) {
      data.settings = JSON.parse(JSON.stringify(data.settings));
      if (data.settings.tgbot) delete data.settings.tgbot.token;
      if (data.settings.discord) delete data.settings.discord.secret;
    }
    const places = {};
    for (const g of Object.values(D.games)) places[g.id] = db.readPlace(g.id);
    for (const p of Object.values(D.places || {})) places[p.id] = db.readPlace(p.id);
    file(res, `robis-backup-${new Date().toISOString().slice(0, 10)}.json`, { exported: new Date().toISOString(), data, places });
  });

}
