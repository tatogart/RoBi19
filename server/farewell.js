// Archive the wall. Existing owners keep their lanterns and badges.
export function installFarewell(api, { db, requireUser, requireAdmin, bad, publicItem }) {
  const D = db.data;
  const F = D.farewell || { wall: [] };
  if (F.on) {
    F.on = false;
    db.save();
  }
  const lantern = D.items[F.itemId];
  const view = (m, me) => {
    const u = D.users[m.uid];
    return { id: m.id, userId: m.uid, username: u ? u.username : '?', text: m.text, created: m.created, edited: m.edited || null, likes: m.likes.length, liked: !!me && m.likes.includes(me.id), mine: !!me && m.uid === me.id };
  };
  const staff = (u) => !!u && (u.isAdmin || (u.perms || []).includes('moderator'));

  api.get('/farewell', (req, res) => {
    const u = req.user;
    const wall = F.wall.filter((m) => !m.hidden);
    const sort = req.query.sort === 'top' ? (a, b) => b.likes.length - a.likes.length || b.id - a.id : (a, b) => b.id - a.id;
    const mine = u ? wall.find((m) => m.uid === u.id) : null;
    res.json({
      active: false, closing: null,
      count: wall.length, players: Object.values(D.users).filter((x) => x.farewellPlayed).length,
      wall: wall.slice().sort(sort).slice(0, 500).map((m) => view(m, u)),
      mine: mine ? view(mine, u) : null,
      lantern: lantern ? { ...publicItem(lantern, u), owned: !!u && (D.inventory[u.id] || []).includes(lantern.id) } : null,
      staff: staff(u),
    });
  });
  api.post(['/farewell/wall', '/farewell/like'], requireUser, (req, res) => bad(res, 'The wall is archived.', 410));
  api.delete('/farewell/wall/:id', requireUser, (req, res) => {
    const m = F.wall.find((x) => x.id === +req.params.id && !x.hidden);
    if (!m) return bad(res, 'That message is gone.', 404);
    if (m.uid !== req.user.id && !staff(req.user)) return bad(res, 'That\'s not your message.', 403);
    m.hidden = true;
    m.hiddenBy = req.user.id;
    db.save();
    res.json({ ok: true });
  });

  api.get('/admin/farewell', requireAdmin, (req, res) => res.json({ on: false, count: F.wall.filter((m) => !m.hidden).length, hidden: F.wall.filter((m) => m.hidden).length, players: Object.values(D.users).filter((x) => x.farewellPlayed).length }));
  api.post('/admin/farewell', requireAdmin, (req, res) => res.json({ on: false }));
}
