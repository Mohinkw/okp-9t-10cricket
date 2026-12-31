(function () {
  const CFG = window.TOURNAMENT_CONFIG;
  const STORAGE_KEY = 'okp9_t10_scoreboard_v1';
  const TEAM_BY_ID = Object.fromEntries(CFG.teams.map((t) => [t.id, t]));

  let state = {
    updatedAt: null,
    manualAwards: { manOfTheSeries: '', bestBatsman: '', bestBowler: '' },
    matches: {},
  };

  let scorerMode = new URLSearchParams(window.location.search).get('admin') === '1';
  let editingMatchId = null;

  // --- Cricket Overs Helpers ---
  // Convert cricket notation (e.g. 9.4 = 9 overs 4 balls) to decimal overs (9.6667)
  function oversToDecimal(val) {
    const num = parseFloat(val);
    if (isNaN(num) || num < 0) return 0;
    const whole = Math.floor(num);
    let balls = Math.round((num - whole) * 10);
    if (balls > 5) balls = 5;
    return whole + balls / 6;
  }

  function decimalToOvers(dec) {
    if (!dec || dec <= 0) return '0.0';
    const totalBalls = Math.round(dec * 6);
    const overs = Math.floor(totalBalls / 6);
    const balls = totalBalls % 6;
    return `${overs}.${balls}`;
  }

  function formatOversStr(val) {
    const num = parseFloat(val);
    if (isNaN(num) || num < 0) return '0.0';
    const whole = Math.floor(num);
    const balls = Math.min(5, Math.round((num - whole) * 10));
    return `${whole}.${balls}`;
  }

  // --- Persistence ---
  async function loadInitialState() {
    const local = localStorage.getItem(STORAGE_KEY);
    if (local) {
      try {
        state = { ...state, ...JSON.parse(local) };
        renderAll();
        return;
      } catch (e) {
        console.warn('Could not parse local scoreboard state', e);
      }
    }
    try {
      const resp = await fetch('tournament-state.json', { cache: 'no-store' });
      if (resp.ok) {
        const data = await resp.json();
        state = { ...state, ...data };
        renderAll();
        return;
      }
    } catch (e) {
      // Fallback when opened directly via file://
    }
    if (window.DEFAULT_TOURNAMENT_STATE) {
      state = { ...state, ...window.DEFAULT_TOURNAMENT_STATE };
    }
    renderAll();
  }

  function saveState() {
    state.updatedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  // --- Standings Calculation (Group Stage Only) ---
  function computeStandings() {
    const rows = {};
    CFG.teams.forEach((t) => {
      rows[t.id] = {
        team: t,
        played: 0,
        won: 0,
        lost: 0,
        tiedOrNR: 0,
        pts: 0,
        runsFor: 0,
        oversFacedDec: 0,
        runsAgainst: 0,
        oversBowledDec: 0,
        nrr: 0,
      };
    });

    CFG.fixtures
      .filter((f) => !f.isFinal)
      .forEach((f) => {
        const m = state.matches[f.id];
        if (!m || m.status === 'upcoming') return;
        const a = rows[f.teamA];
        const b = rows[f.teamB];
        if (!a || !b) return;

        a.played += 1;
        b.played += 1;

        if (m.status === 'nr') {
          a.tiedOrNR += 1;
          b.tiedOrNR += 1;
          a.pts += CFG.points.noResult;
          b.pts += CFG.points.noResult;
          return;
        }

        const rA = Number(m.runsA) || 0;
        const rB = Number(m.runsB) || 0;
        const ovADec = m.allOutA || Number(m.wktsA) >= CFG.maxWickets ? CFG.oversPerInnings : oversToDecimal(m.oversA);
        const ovBDec = m.allOutB || Number(m.wktsB) >= CFG.maxWickets ? CFG.oversPerInnings : oversToDecimal(m.oversB);

        a.runsFor += rA;
        a.oversFacedDec += ovADec;
        a.runsAgainst += rB;
        a.oversBowledDec += ovBDec;

        b.runsFor += rB;
        b.oversFacedDec += ovBDec;
        b.runsAgainst += rA;
        b.oversBowledDec += ovADec;

        if (m.status === 'tie' || rA === rB) {
          a.tiedOrNR += 1;
          b.tiedOrNR += 1;
          a.pts += CFG.points.tie;
          b.pts += CFG.points.tie;
        } else if (rA > rB) {
          a.won += 1;
          a.pts += CFG.points.win;
          b.lost += 1;
        } else {
          b.won += 1;
          b.pts += CFG.points.win;
          a.lost += 1;
        }
      });

    const list = Object.values(rows);
    list.forEach((r) => {
      const rrFor = r.oversFacedDec > 0 ? r.runsFor / r.oversFacedDec : 0;
      const rrAgainst = r.oversBowledDec > 0 ? r.runsAgainst / r.oversBowledDec : 0;
      r.nrr = r.oversFacedDec > 0 || r.oversBowledDec > 0 ? rrFor - rrAgainst : 0;
    });

    list.sort((x, y) => {
      if (y.pts !== x.pts) return y.pts - x.pts;
      if (Math.abs(y.nrr - x.nrr) > 1e-6) return y.nrr - x.nrr;
      if (y.won !== x.won) return y.won - x.won;
      return y.runsFor - x.runsFor;
    });

    return list;
  }

  // --- Player Leaderboards & MVP Calculation ---
  function computePlayerStats() {
    const map = {};
    const ensure = (playerKey) => {
      if (!map[playerKey]) {
        const [teamId, ...rest] = playerKey.split('::');
        map[playerKey] = {
          key: playerKey,
          teamId,
          teamName: TEAM_BY_ID[teamId]?.name || teamId,
          name: rest.join('::'),
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          hs: 0,
          wickets: 0,
          oversDec: 0,
          runsConceded: 0,
          bestW: 0,
          bestR: 999,
          catches: 0,
          motm: 0,
          mvp: 0,
        };
      }
      return map[playerKey];
    };

    Object.values(state.matches).forEach((m) => {
      if (!m || m.status === 'upcoming') return;
      if (m.motm) {
        ensure(m.motm).motm += 1;
      }
      (m.playerStats || []).forEach((ps) => {
        if (!ps.player) return;
        const p = ensure(ps.player);
        const r = Number(ps.runs) || 0;
        const b = Number(ps.balls) || 0;
        const f4 = Number(ps.fours) || 0;
        const f6 = Number(ps.sixes) || 0;
        const w = Number(ps.wickets) || 0;
        const ov = oversToDecimal(ps.overs);
        const rc = Number(ps.runsConceded) || 0;
        const cat = Number(ps.catches) || 0;

        p.runs += r;
        p.balls += b;
        p.fours += f4;
        p.sixes += f6;
        if (r > p.hs) p.hs = r;

        p.wickets += w;
        p.oversDec += ov;
        p.runsConceded += rc;
        if (w > 0 && (w > p.bestW || (w === p.bestW && rc < p.bestR))) {
          p.bestW = w;
          p.bestR = rc;
        }
        p.catches += cat;
      });
    });

    const wts = CFG.mvpWeights;
    const all = Object.values(map);
    all.forEach((p) => {
      p.mvp =
        p.runs * wts.run +
        p.fours * wts.four +
        p.sixes * wts.six +
        p.wickets * wts.wicket +
        p.catches * wts.catchOrRO +
        p.motm * wts.motmBonus;
    });

    return {
      mvp: [...all].sort((a, b) => b.mvp - a.mvp || b.runs - a.runs || b.wickets - a.wickets),
      batting: [...all].filter((p) => p.runs > 0 || p.balls > 0).sort((a, b) => b.runs - a.runs || a.balls - b.balls),
      bowling: [...all].filter((p) => p.wickets > 0 || p.oversDec > 0).sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded),
    };
  }

  function resolveFinalTeams(standings) {
    const finalSaved = state.matches[7];
    const teamAId = finalSaved?.teamA || standings[0]?.team.id || null;
    const teamBId = finalSaved?.teamB || standings[1]?.team.id || null;
    return { teamAId, teamBId };
  }

  function getMatchResultText(match, teamAName, teamBName) {
    if (!match || match.status === 'upcoming') return '';
    if (match.note) return match.note;
    if (match.status === 'nr') return 'No Result / Abandoned';
    if (match.status === 'tie' || Number(match.runsA) === Number(match.runsB)) return 'Match Tied';
    const diff = Math.abs((Number(match.runsA) || 0) - (Number(match.runsB) || 0));
    const winner = Number(match.runsA) > Number(match.runsB) ? teamAName : teamBName;
    return `${winner} won by ${diff} runs`;
  }

  // --- Rendering ---
  function renderAll() {
    const standings = computeStandings();
    const leaderboards = computePlayerStats();
    const groupDoneCount = CFG.fixtures.filter((f) => !f.isFinal && state.matches[f.id] && state.matches[f.id].status !== 'upcoming').length;
    const finalMatch = state.matches[7];
    const { teamAId: fAId, teamBId: fBId } = resolveFinalTeams(standings);

    // Status Badge
    const badge = document.getElementById('tournamentStatus');
    if (finalMatch && finalMatch.status === 'completed') {
      badge.textContent = '11TH RAISING DAY • TOURNAMENT COMPLETE';
    } else if (groupDoneCount >= 6) {
      badge.textContent = '11TH RAISING DAY • GRAND FINAL READY';
    } else {
      badge.textContent = `11TH RAISING DAY • GROUP STAGE (${groupDoneCount}/6 PLAYED)`;
    }

    // Awards Grid (Winner, Runners-Up, Man of the Series, Best Batsman / Bowler)
    let winnerTeam = null;
    let runnerUpTeam = null;
    if (finalMatch && finalMatch.status === 'completed' && fAId && fBId) {
      const rA = Number(finalMatch.runsA) || 0;
      const rB = Number(finalMatch.runsB) || 0;
      if (rA > rB) {
        winnerTeam = TEAM_BY_ID[fAId];
        runnerUpTeam = TEAM_BY_ID[fBId];
      } else if (rB > rA) {
        winnerTeam = TEAM_BY_ID[fBId];
        runnerUpTeam = TEAM_BY_ID[fAId];
      }
    }

    const topMvp = leaderboards.mvp[0];
    const topBat = leaderboards.batting[0];
    const topBowl = leaderboards.bowling[0];

    document.getElementById('awardsGrid').innerHTML = `
      <div class="award-card champion">
        ${winnerTeam ? `<img src="${winnerTeam.logo}" class="award-logo" alt="${winnerTeam.name}" />` : `<div class="award-icon">🏆</div>`}
        <div>
          <div class="award-label">Champion (Winner)</div>
          <div class="award-value">${winnerTeam ? winnerTeam.name : 'TBD'}</div>
          <div class="award-sub">${winnerTeam ? 'Grand Final Winner' : 'Decided Sat, 02 Jan 2027'}</div>
        </div>
      </div>
      <div class="award-card">
        ${runnerUpTeam ? `<img src="${runnerUpTeam.logo}" class="award-logo" alt="${runnerUpTeam.name}" />` : `<div class="award-icon">🥈</div>`}
        <div>
          <div class="award-label">Runners-Up</div>
          <div class="award-value">${runnerUpTeam ? runnerUpTeam.name : 'TBD'}</div>
          <div class="award-sub">${runnerUpTeam ? 'Grand Final Finalist' : 'Top 2 advance to Final'}</div>
        </div>
      </div>
      <div class="award-card">
        <div class="award-icon">⭐</div>
        <div>
          <div class="award-label">Man of the Series</div>
          <div class="award-value">${topMvp ? topMvp.name : 'TBD'}</div>
          <div class="award-sub">${topMvp ? `${topMvp.teamName} • ${topMvp.mvp} MVP pts` : 'Enter player stats to rank'}</div>
        </div>
      </div>
      <div class="award-card">
        <div class="award-icon">🏏</div>
        <div>
          <div class="award-label">Best Batsman / Bowler</div>
          <div class="award-value" style="font-size:15px;">${topBat ? `${topBat.name} (${topBat.runs}r)` : 'Runs: TBD'}</div>
          <div class="award-sub">${topBowl ? `🎯 ${topBowl.name} (${topBowl.wickets}w)` : 'Wickets: TBD'}</div>
        </div>
      </div>
    `;

    // Points Table
    document.getElementById('pointsTableBody').innerHTML = standings
      .map((r, i) => {
        const isQual = i < 2 && groupDoneCount > 0;
        const nrrStr = `${r.nrr >= 0 ? '+' : ''}${r.nrr.toFixed(3)}`;
        const nrrCls = r.nrr > 0 ? 'nrr-pos' : r.nrr < 0 ? 'nrr-neg' : '';
        return `
          <tr class="${isQual ? 'qualify-row' : ''}">
            <td><strong>${i + 1}</strong></td>
            <td class="team-cell">
              <img src="${r.team.logo}" alt="${r.team.name}" />
              <div class="team-meta">
                <div class="team-name-line">${r.team.name}${isQual ? '<span class="qual-badge">Q</span>' : ''}</div>
                <div class="team-sub-line">${r.team.group} • ${r.team.captain}</div>
              </div>
            </td>
            <td>${r.played}</td>
            <td>${r.won}</td>
            <td>${r.lost}</td>
            <td class="hide-mobile">${r.tiedOrNR}</td>
            <td class="hide-mobile">${r.runsFor}</td>
            <td class="hide-mobile">${decimalToOvers(r.oversFacedDec)}</td>
            <td class="hide-mobile">${r.runsAgainst}</td>
            <td class="hide-mobile">${decimalToOvers(r.oversBowledDec)}</td>
            <td class="${nrrCls}">${nrrStr}</td>
            <td class="pts-cell">${r.pts}</td>
          </tr>
        `;
      })
      .join('');

    // Matches Grid
    document.getElementById('matchesGrid').innerHTML = CFG.fixtures
      .map((f) => {
        const m = state.matches[f.id];
        const status = m?.status || 'upcoming';
        const teamAId = f.isFinal ? fAId : f.teamA;
        const teamBId = f.isFinal ? fBId : f.teamB;
        const tA = TEAM_BY_ID[teamAId];
        const tB = TEAM_BY_ID[teamBId];
        const nameA = f.isFinal && groupDoneCount < 6 && !m?.teamA ? '1st in Group Stage' : tA?.name || 'TBD';
        const nameB = f.isFinal && groupDoneCount < 6 && !m?.teamB ? '2nd in Group Stage' : tB?.name || 'TBD';

        const rA = Number(m?.runsA) || 0;
        const rB = Number(m?.runsB) || 0;
        const aWon = status === 'completed' && rA > rB;
        const bWon = status === 'completed' && rB > rA;
        const resText = getMatchResultText(m, nameA, nameB);
        const motmName = m?.motm ? m.motm.split('::').slice(1).join('::') : '';

        return `
          <div class="match-card ${f.isFinal ? 'final-card' : ''}">
            <div class="match-head">
              <span>${f.isFinal ? '🏆 GRAND FINAL' : `MATCH ${f.id}`} • ${f.day}, ${f.date} • ${f.time}</span>
              <span class="status-pill ${status === 'upcoming' ? 'status-upcoming' : 'status-completed'}">
                ${status === 'upcoming' ? 'UPCOMING' : status === 'nr' ? 'NO RESULT' : 'COMPLETED'}
              </span>
            </div>

            <div class="match-team-row">
              <div class="match-team-info ${aWon ? 'match-winner' : ''}">
                ${tA ? `<img src="${tA.logo}" alt="${nameA}" />` : ''}
                <span>${nameA}</span>
              </div>
              <div class="match-score ${aWon ? 'match-winner' : ''}">
                ${status !== 'upcoming' && status !== 'nr' ? `${m.runsA}/${m.wktsA}<small>(${formatOversStr(m.oversA)} ov)</small>` : '—'}
              </div>
            </div>

            <div class="match-team-row">
              <div class="match-team-info ${bWon ? 'match-winner' : ''}">
                ${tB ? `<img src="${tB.logo}" alt="${nameB}" />` : ''}
                <span>${nameB}</span>
              </div>
              <div class="match-score ${bWon ? 'match-winner' : ''}">
                ${status !== 'upcoming' && status !== 'nr' ? `${m.runsB}/${m.wktsB}<small>(${formatOversStr(m.oversB)} ov)</small>` : '—'}
              </div>
            </div>

            <div class="match-foot">
              <div>
                <div class="match-result">${resText || (f.isFinal ? 'Top 2 Teams of Group Stage' : 'Match yet to be played')}</div>
                ${motmName ? `<div class="match-motm">⭐ MOTM: ${motmName}</div>` : ''}
              </div>
              ${scorerMode ? `<button class="btn btn-primary" data-edit-match="${f.id}">Edit Score</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    // Leaderboards
    document.getElementById('mvpTableBody').innerHTML = leaderboards.mvp.length
      ? leaderboards.mvp
          .map(
            (p, idx) => `
          <tr>
            <td><strong>${idx + 1}</strong></td>
            <td class="left-align"><strong>${p.name}</strong><div class="mobile-only-sub">${p.teamName}</div></td>
            <td class="left-align hide-mobile">${p.teamName}</td>
            <td>${p.runs}</td>
            <td>${p.wickets}</td>
            <td class="hide-mobile">${p.catches}</td>
            <td class="hide-mobile">${p.motm}</td>
            <td class="pts-cell">${p.mvp}</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="8" class="empty-state">No player stats entered yet. Switch on <strong>Scorer Mode</strong> to add match stats.</td></tr>`;

    document.getElementById('battingTableBody').innerHTML = leaderboards.batting.length
      ? leaderboards.batting
          .map((p, idx) => {
            const sr = p.balls > 0 ? ((p.runs / p.balls) * 100).toFixed(0) : '0';
            return `
          <tr>
            <td><strong>${idx + 1}</strong></td>
            <td class="left-align"><strong>${p.name}</strong><div class="mobile-only-sub">${p.teamName}</div></td>
            <td class="left-align hide-mobile">${p.teamName}</td>
            <td class="pts-cell">${p.runs}</td>
            <td>${p.balls}</td>
            <td class="hide-mobile">${p.fours}</td>
            <td class="hide-mobile">${p.sixes}</td>
            <td>${sr}</td>
            <td class="hide-mobile">${p.hs}</td>
          </tr>`;
          })
          .join('')
      : `<tr><td colspan="9" class="empty-state">Batting leaderboard populates automatically once match stats are recorded.</td></tr>`;

    document.getElementById('bowlingTableBody').innerHTML = leaderboards.bowling.length
      ? leaderboards.bowling
          .map((p, idx) => {
            const econ = p.oversDec > 0 ? (p.runsConceded / p.oversDec).toFixed(1) : '0.0';
            const best = p.bestW > 0 ? `${p.bestW}/${p.bestR}` : '—';
            return `
          <tr>
            <td><strong>${idx + 1}</strong></td>
            <td class="left-align"><strong>${p.name}</strong><div class="mobile-only-sub">${p.teamName}</div></td>
            <td class="left-align hide-mobile">${p.teamName}</td>
            <td class="pts-cell">${p.wickets}</td>
            <td>${decimalToOvers(p.oversDec)}</td>
            <td>${p.runsConceded}</td>
            <td>${econ}</td>
            <td class="hide-mobile">${best}</td>
          </tr>`;
          })
          .join('')
      : `<tr><td colspan="8" class="empty-state">Bowling leaderboard populates automatically once match stats are recorded.</td></tr>`;

    // Squads
    document.getElementById('squadsGrid').innerHTML = CFG.teams
      .map(
        (t) => `
      <div class="squad-card">
        <div class="squad-head">
          <img src="${t.logo}" alt="${t.name}" />
          <div>
            <div style="font-size:11px; color:var(--gold); font-weight:800; letter-spacing:1px;">${t.group.toUpperCase()}</div>
            <div style="font-family:'Oswald',sans-serif; font-size:21px; letter-spacing:0.6px;">${t.name}</div>
            <div style="font-size:11px; color:var(--muted);">${t.bnName}</div>
          </div>
        </div>
        <ul class="squad-list">
          ${t.squad
            .map(
              (pl, idx) => `
            <li>
              <span>${idx + 1}. ${pl.name}</span>
              <span class="role-tag ${pl.role === 'Captain' ? 'cap' : pl.role === 'Extra' ? 'extra' : ''}">${pl.role}</span>
            </li>`
            )
            .join('')}
        </ul>
      </div>`
      )
      .join('');

    // Officials
    document.getElementById('officialsGrid').innerHTML = CFG.officials
      .map(
        (o) => `
      <div class="official-card">
        <div class="official-role">${o.role} (${o.bnRole})</div>
        <div class="official-name">${o.name}</div>
      </div>`
      )
      .join('');

    // Scorer mode buttons
    const scorerBtn = document.getElementById('toggleScorerBtn');
    scorerBtn.textContent = scorerMode ? '🔓 Scorer Mode ON' : '🔒 Scorer Mode';
    scorerBtn.classList.toggle('btn-active', scorerMode);
    document.getElementById('importJsonBtn').style.display = scorerMode ? 'inline-block' : 'none';
    document.getElementById('resetBtn').style.display = scorerMode ? 'inline-block' : 'none';

    // Bind Edit Buttons
    document.querySelectorAll('[data-edit-match]').forEach((btn) => {
      btn.addEventListener('click', () => openMatchModal(Number(btn.dataset.editMatch)));
    });
  }

  // --- Match Editor Modal ---
  function buildPlayerOptions(teamAId, teamBId, selectedVal) {
    let html = `<option value="">— Select Player —</option>`;
    [teamAId, teamBId].filter(Boolean).forEach((tid) => {
      const t = TEAM_BY_ID[tid];
      if (!t) return;
      html += `<optgroup label="${t.name}">`;
      t.squad.forEach((pl) => {
        const key = `${t.id}::${pl.name}`;
        html += `<option value="${key}" ${key === selectedVal ? 'selected' : ''}>${pl.name}</option>`;
      });
      html += `</optgroup>`;
    });
    return html;
  }

  function addPlayerStatRow(teamAId, teamBId, existing = {}) {
    const container = document.getElementById('playerStatsContainer');
    const row = document.createElement('div');
    row.className = 'stats-editor-row';
    const b46 = existing.fours || existing.sixes ? `${existing.fours || 0}/${existing.sixes || 0}` : '';
    row.innerHTML = `
      <select class="ps-player">${buildPlayerOptions(teamAId, teamBId, existing.player || '')}</select>
      <input type="number" class="ps-runs" min="0" placeholder="R" value="${existing.runs ?? ''}" />
      <input type="number" class="ps-balls" min="0" placeholder="B" value="${existing.balls ?? ''}" />
      <input type="text" class="ps-b46" placeholder="4/6" value="${b46}" />
      <input type="number" class="ps-wkts" min="0" max="10" placeholder="W" value="${existing.wickets ?? ''}" />
      <input type="text" class="ps-ov" placeholder="Ov" value="${existing.overs ?? ''}" />
      <input type="number" class="ps-rc" min="0" placeholder="RC" value="${existing.runsConceded ?? ''}" />
      <button type="button" class="btn btn-danger" style="padding:5px 8px;" title="Remove">×</button>
    `;
    row.querySelector('button').addEventListener('click', () => row.remove());
    container.appendChild(row);
  }

  function openMatchModal(matchId) {
    editingMatchId = matchId;
    const f = CFG.fixtures.find((x) => x.id === matchId);
    const saved = state.matches[matchId] || {};
    const standings = computeStandings();

    const finalSelectors = document.getElementById('finalTeamSelectors');
    let teamAId = f.teamA;
    let teamBId = f.teamB;

    if (f.isFinal) {
      finalSelectors.style.display = 'grid';
      const fASel = document.getElementById('finalTeamA');
      const fBSel = document.getElementById('finalTeamB');
      teamAId = saved.teamA || standings[0]?.team.id || 'admin';
      teamBId = saved.teamB || standings[1]?.team.id || 'civil';
      const opts = CFG.teams.map((t) => `<option value="${t.id}">${t.name}</option>`).join('');
      fASel.innerHTML = opts;
      fBSel.innerHTML = opts;
      fASel.value = teamAId;
      fBSel.value = teamBId;
    } else {
      finalSelectors.style.display = 'none';
    }

    document.getElementById('modalTitle').textContent = f.isFinal ? 'Grand Final — Enter Score' : `Match ${f.id} — Enter Score`;
    document.getElementById('teamALabel').textContent = TEAM_BY_ID[teamAId]?.name || 'Team A';
    document.getElementById('teamBLabel').textContent = TEAM_BY_ID[teamBId]?.name || 'Team B';
    document.getElementById('matchStatusSelect').value = saved.status || 'completed';
    document.getElementById('runsA').value = saved.runsA ?? 0;
    document.getElementById('wktsA').value = saved.wktsA ?? 0;
    document.getElementById('oversA').value = saved.oversA ?? '10.0';
    document.getElementById('allOutA').checked = !!saved.allOutA;
    document.getElementById('runsB').value = saved.runsB ?? 0;
    document.getElementById('wktsB').value = saved.wktsB ?? 0;
    document.getElementById('oversB').value = saved.oversB ?? '10.0';
    document.getElementById('allOutB').checked = !!saved.allOutB;
    document.getElementById('matchNote').value = saved.note || '';
    document.getElementById('motmSelect').innerHTML = buildPlayerOptions(teamAId, teamBId, saved.motm || '');

    const statsContainer = document.getElementById('playerStatsContainer');
    statsContainer.innerHTML = '';
    (saved.playerStats || []).forEach((ps) => addPlayerStatRow(teamAId, teamBId, ps));

    document.getElementById('matchModal').classList.add('open');
  }

  function closeMatchModal() {
    document.getElementById('matchModal').classList.remove('open');
    editingMatchId = null;
  }

  document.getElementById('closeModalBtn').addEventListener('click', closeMatchModal);
  document.getElementById('cancelModalBtn').addEventListener('click', closeMatchModal);

  document.getElementById('addPlayerStatBtn').addEventListener('click', () => {
    const f = CFG.fixtures.find((x) => x.id === editingMatchId);
    const tA = f.isFinal ? document.getElementById('finalTeamA').value : f.teamA;
    const tB = f.isFinal ? document.getElementById('finalTeamB').value : f.teamB;
    addPlayerStatRow(tA, tB);
  });

  document.getElementById('matchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = CFG.fixtures.find((x) => x.id === editingMatchId);
    const status = document.getElementById('matchStatusSelect').value;

    const playerStats = [];
    document.querySelectorAll('#playerStatsContainer .stats-editor-row').forEach((row) => {
      const player = row.querySelector('.ps-player').value;
      if (!player) return;
      const b46 = (row.querySelector('.ps-b46').value || '').trim();
      let fours = 0;
      let sixes = 0;
      if (b46.includes('/')) {
        const parts = b46.split('/');
        fours = parseInt(parts[0], 10) || 0;
        sixes = parseInt(parts[1], 10) || 0;
      } else if (b46) {
        fours = parseInt(b46, 10) || 0;
      }
      playerStats.push({
        player,
        runs: Number(row.querySelector('.ps-runs').value) || 0,
        balls: Number(row.querySelector('.ps-balls').value) || 0,
        fours,
        sixes,
        wickets: Number(row.querySelector('.ps-wkts').value) || 0,
        overs: row.querySelector('.ps-ov').value || '0',
        runsConceded: Number(row.querySelector('.ps-rc').value) || 0,
        catches: 0,
      });
    });

    state.matches[editingMatchId] = {
      status,
      teamA: f.isFinal ? document.getElementById('finalTeamA').value : f.teamA,
      teamB: f.isFinal ? document.getElementById('finalTeamB').value : f.teamB,
      runsA: Number(document.getElementById('runsA').value) || 0,
      wktsA: Number(document.getElementById('wktsA').value) || 0,
      oversA: document.getElementById('oversA').value || '10.0',
      allOutA: document.getElementById('allOutA').checked,
      runsB: Number(document.getElementById('runsB').value) || 0,
      wktsB: Number(document.getElementById('wktsB').value) || 0,
      oversB: document.getElementById('oversB').value || '10.0',
      allOutB: document.getElementById('allOutB').checked,
      motm: document.getElementById('motmSelect').value || '',
      note: document.getElementById('matchNote').value.trim(),
      playerStats,
    };

    saveState();
    closeMatchModal();
    renderAll();
  });

  // --- Tabs & Controls ---
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  document.getElementById('toggleScorerBtn').addEventListener('click', () => {
    scorerMode = !scorerMode;
    renderAll();
  });

  document.getElementById('exportJsonBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tournament-state.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('importJsonBtn').addEventListener('click', () => {
    document.getElementById('importJsonInput').click();
  });

  document.getElementById('importJsonInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        state = JSON.parse(reader.result);
        saveState();
        renderAll();
      } catch (err) {
        alert('Invalid JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  document.getElementById('resetBtn').addEventListener('click', () => {
    if (!confirm('Reset all entered match scores and stats?')) return;
    state = { updatedAt: null, manualAwards: { manOfTheSeries: '', bestBatsman: '', bestBowler: '' }, matches: {} };
    localStorage.removeItem(STORAGE_KEY);
    renderAll();
  });

  loadInitialState();
})();
