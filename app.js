(function () {
  const CFG = window.TOURNAMENT_CONFIG;
  const wts = CFG.mvpWeights;
  const TEAM_BY_ID = Object.fromEntries(CFG.teams.map((t) => [t.id, t]));

  let state = {
    updatedAt: null,
    manualAwards: { manOfTheSeries: '', bestBatsman: '', bestBowler: '' },
    matches: {},
  };

  // --- Cricket Overs Helpers ---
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

  // --- Load Published Tournament State ---
  async function loadInitialState() {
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

        if (m.status === 'super_over' && m.superOverWinner) {
          // Super Over counts for match points (W/L) only; main innings already added to NRR
          if (m.superOverWinner === f.teamA) {
            a.won += 1;
            a.pts += CFG.points.win;
            b.lost += 1;
          } else {
            b.won += 1;
            b.pts += CFG.points.win;
            a.lost += 1;
          }
        } else if (m.status === 'tie' || rA === rB) {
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

    const all = Object.values(map);
    all.forEach((p) => {
      p.runPts = p.runs * wts.run;
      p.fourPts = p.fours * wts.four;
      p.sixPts = p.sixes * wts.six;
      p.wicketPts = p.wickets * wts.wicket;
      p.catchPts = p.catches * wts.catchOrRO;
      p.motmPts = p.motm * wts.motmBonus;
      p.mvp = p.runPts + p.fourPts + p.sixPts + p.wicketPts + p.catchPts + p.motmPts;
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
          <div class="award-label">Champion</div>
          <div class="award-value">${winnerTeam ? winnerTeam.name : 'TBD'}</div>
          <div class="award-sub">${winnerTeam ? 'Grand Final Winner' : 'Final: 02 Jan 2027'}</div>
        </div>
      </div>
      <div class="award-card">
        ${runnerUpTeam ? `<img src="${runnerUpTeam.logo}" class="award-logo" alt="${runnerUpTeam.name}" />` : `<div class="award-icon">🥈</div>`}
        <div>
          <div class="award-label">Runners-Up</div>
          <div class="award-value">${runnerUpTeam ? runnerUpTeam.name : 'TBD'}</div>
          <div class="award-sub">${runnerUpTeam ? 'Grand Final Finalist' : 'Top 2 advance'}</div>
        </div>
      </div>
      <div class="award-card">
        <div class="award-icon">⭐</div>
        <div>
          <div class="award-label">Man of the Series</div>
          <div class="award-value">${topMvp ? topMvp.name : 'TBD'}</div>
          <div class="award-sub">${topMvp ? `${topMvp.teamName} • ${topMvp.mvp} pts` : 'Pending stats'}</div>
        </div>
      </div>
      <div class="award-card">
        <div class="award-icon">🏏</div>
        <div>
          <div class="award-label">Best Bat / Bowl</div>
          <div class="award-value" style="font-size:13px;">${topBat ? `${topBat.name} (${topBat.runs}r)` : 'Runs: TBD'}</div>
          <div class="award-sub">${topBowl ? `🎯 ${topBowl.name} (${topBowl.wickets}w)` : 'Wickets: TBD'}</div>
        </div>
      </div>
    `;

    document.getElementById('pointsTableBody').innerHTML = standings
      .map((r, i) => {
        const isQual = i < 2 && groupDoneCount > 0;
        const nrrStr = `${r.nrr >= 0 ? '+' : ''}${r.nrr.toFixed(3)}`;
        const nrrCls = r.nrr > 0 ? 'nrr-pos' : r.nrr < 0 ? 'nrr-neg' : '';
        return `
          <tr class="team-table-row ${isQual ? 'qualify-row' : ''}" data-team-id="${r.team.id}">
            <td><strong>${i + 1}</strong></td>
            <td class="team-cell">
              <img src="${r.team.logo}" alt="${r.team.name}" />
              <div class="team-meta">
                <div class="team-name-line">${r.team.name}${isQual ? '<span class="qual-badge">Q</span>' : ''} <span class="mvp-toggle-ico">▸</span></div>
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

        const isCompleted = status !== 'upcoming';
        return `
          <div class="match-card ${f.isFinal ? 'final-card' : ''} ${isCompleted ? 'clickable-card' : ''}" ${isCompleted ? `data-match-id="${f.id}"` : ''}>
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
              ${isCompleted ? `<span class="view-sc-btn">Scorecard →</span>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    document.getElementById('mvpTableBody').innerHTML = leaderboards.mvp.length
      ? leaderboards.mvp
          .map((p, idx) => {
            const parts = [];
            if (p.runPts > 0) parts.push(`<span>Runs: <strong>${p.runs}</strong> × ${wts.run} = <b>${p.runPts}</b></span>`);
            if (p.fourPts > 0) parts.push(`<span>4s: <strong>${p.fours}</strong> × ${wts.four} = <b>${p.fourPts}</b></span>`);
            if (p.sixPts > 0) parts.push(`<span>6s: <strong>${p.sixes}</strong> × ${wts.six} = <b>${p.sixPts}</b></span>`);
            if (p.wicketPts > 0) parts.push(`<span>Wickets: <strong>${p.wickets}</strong> × ${wts.wicket} = <b>${p.wicketPts}</b></span>`);
            if (p.catchPts > 0) parts.push(`<span>Cat/RO: <strong>${p.catches}</strong> × ${wts.catchOrRO} = <b>${p.catchPts}</b></span>`);
            if (p.motmPts > 0) parts.push(`<span>MOTM: <strong>${p.motm}</strong> × ${wts.motmBonus} = <b>${p.motmPts}</b></span>`);
            const breakdownHtml = parts.length
              ? parts.join(' + ')
              : '<span>No scoring events yet</span>';

            return `
          <tr class="mvp-row" data-mvp-idx="${idx}">
            <td><strong>${idx + 1}</strong></td>
            <td class="left-align">
              <div class="mvp-player-line">
                <strong>${p.name}</strong>
                <span class="mvp-toggle-ico" aria-hidden="true">▾</span>
              </div>
              <div class="mobile-only-sub">${p.teamName}</div>
            </td>
            <td class="left-align hide-mobile">${p.teamName}</td>
            <td>${p.runs}</td>
            <td>${p.wickets}</td>
            <td class="hide-mobile">${p.catches}</td>
            <td class="hide-mobile">${p.motm}</td>
            <td class="pts-cell">${p.mvp}</td>
          </tr>
          <tr class="mvp-detail-row" id="mvp-detail-${idx}">
            <td colspan="8">
              <div class="mvp-breakdown">
                ${breakdownHtml}
                <span class="mvp-eq">= <strong>${p.mvp} PTS</strong></span>
              </div>
            </td>
          </tr>`;
          })
          .join('')
      : `<tr><td colspan="8" class="empty-state">No player stats entered yet.</td></tr>`;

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
      : `<tr><td colspan="9" class="empty-state">Batting leaderboard populates automatically after matches.</td></tr>`;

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
      : `<tr><td colspan="8" class="empty-state">Bowling leaderboard populates automatically after matches.</td></tr>`;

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

    document.getElementById('officialsGrid').innerHTML = CFG.officials
      .map(
        (o) => `
      <div class="official-card">
        <div class="official-role">${o.role} (${o.bnRole})</div>
        <div class="official-name">${o.name}</div>
      </div>`
      )
      .join('');

    // Bind team rows in points table to open Team Details & NRR modal
    document.querySelectorAll('.team-table-row[data-team-id]').forEach((row) => {
      row.addEventListener('click', () => openTeamModal(row.dataset.teamId));
    });

    // Bind completed match cards to open scorecard modal
    document.querySelectorAll('.clickable-card[data-match-id]').forEach((card) => {
      card.addEventListener('click', () => openScorecardModal(Number(card.dataset.matchId)));
    });

    // Bind MVP rows to expand/collapse point distribution
    document.querySelectorAll('.mvp-row[data-mvp-idx]').forEach((row) => {
      row.addEventListener('click', () => {
        const detail = document.getElementById(`mvp-detail-${row.dataset.mvpIdx}`);
        if (!detail) return;
        const isOpen = detail.classList.toggle('open');
        row.classList.toggle('open', isOpen);
      });
    });
  }

  // --- Team Details & NRR Calculation Modal ---
  function openTeamModal(teamId) {
    const standings = computeStandings();
    const rankIdx = standings.findIndex((x) => x.team.id === teamId);
    const row = standings[rankIdx];
    if (!row) return;

    const t = row.team;
    const rrFor = row.oversFacedDec > 0 ? row.runsFor / row.oversFacedDec : 0;
    const rrAgainst = row.oversBowledDec > 0 ? row.runsAgainst / row.oversBowledDec : 0;
    const nrrStr = `${row.nrr >= 0 ? '+' : ''}${row.nrr.toFixed(3)}`;

    // Match history for this team (Group Stage + Final if playing)
    const matchRows = CFG.fixtures
      .filter((f) => {
        if (f.isFinal) {
          const fm = state.matches[7];
          return fm && (fm.teamA === teamId || fm.teamB === teamId);
        }
        return f.teamA === teamId || f.teamB === teamId;
      })
      .map((f) => {
        const m = state.matches[f.id];
        const status = m?.status || 'upcoming';
        const isTeamA = f.isFinal ? m.teamA === teamId : f.teamA === teamId;
        const oppId = isTeamA ? (f.isFinal ? m.teamB : f.teamB) : f.isFinal ? m.teamA : f.teamA;
        const opp = TEAM_BY_ID[oppId];

        if (status === 'upcoming') {
          return `
            <div class="td-match-item">
              <div class="td-match-top">
                <span class="td-res-badge upcoming">UP</span>
                <strong>vs ${opp?.name || 'TBD'}</strong>
                <span class="td-date">${f.date}</span>
              </div>
              <div class="td-match-sub">${f.isFinal ? 'Grand Final' : `Match ${f.id}`} • ${f.time}</div>
            </div>`;
        }

        const myR = isTeamA ? m.runsA : m.runsB;
        const myW = isTeamA ? m.wktsA : m.wktsB;
        const myOvRaw = isTeamA ? m.oversA : m.oversB;
        const myAllOut = isTeamA ? m.allOutA : m.allOutB;
        const opR = isTeamA ? m.runsB : m.runsA;
        const opW = isTeamA ? m.wktsB : m.wktsA;
        const opOvRaw = isTeamA ? m.oversB : m.oversA;
        const opAllOut = isTeamA ? m.allOutB : m.allOutA;

        let resCode = 'L';
        let resCls = 'loss';
        if (status === 'super_over' && m.superOverWinner) {
          resCode = m.superOverWinner === teamId ? 'W' : 'L';
          resCls = resCode === 'W' ? 'win' : 'loss';
        } else if (myR > opR) {
          resCode = 'W';
          resCls = 'win';
        } else if (myR === opR) {
          resCode = 'T';
          resCls = 'upcoming';
        }

        const nrrNote = f.isFinal
          ? ' (Final — not in Group NRR)'
          : status === 'super_over'
            ? ' (Super Over excluded from NRR)'
            : '';

        return `
          <div class="td-match-item">
            <div class="td-match-top">
              <span class="td-res-badge ${resCls}">${resCode}</span>
              <strong>vs ${opp?.name || 'TBD'}</strong>
              <span class="td-date">${myR}/${myW} (${formatOversStr(myOvRaw)}) vs ${opR}/${opW} (${formatOversStr(opOvRaw)})</span>
            </div>
            <div class="td-match-sub">
              ${getMatchResultText(m, isTeamA ? t.name : opp?.name || '', isTeamA ? opp?.name || '' : t.name)}${nrrNote}
              ${myAllOut ? ' • Own innings All Out → counted as 10.0 ov' : ''}
              ${opAllOut ? ' • Opponent All Out → counted as 10.0 ov' : ''}
            </div>
          </div>`;
      })
      .join('');

    // Top performers from this team
    const leaderboards = computePlayerStats();
    const teamPlayers = leaderboards.mvp.filter((p) => p.teamId === teamId).slice(0, 4);
    const playersHtml = teamPlayers.length
      ? teamPlayers
          .map(
            (p) => `
          <div class="td-player-chip">
            <div><strong>${p.name}</strong><div class="td-match-sub">${p.runs}r • ${p.wickets}w${p.motm ? ` • ${p.motm} MOTM` : ''}</div></div>
            <span class="pts-cell" style="font-size:14px;">${p.mvp} pts</span>
          </div>`
          )
          .join('')
      : `<div class="empty-state" style="padding:12px;">No individual stats recorded yet.</div>`;

    document.getElementById('teamModalTitle').textContent = `${t.name} — Details`;
    document.getElementById('teamModalBody').innerHTML = `
      <div class="td-hero">
        <img src="${t.logo}" alt="${t.name}" class="td-hero-logo" />
        <div style="flex:1;">
          <div style="font-size:11px; color:var(--gold); font-weight:800; letter-spacing:1px;">${t.group.toUpperCase()} • RANK #${rankIdx + 1}</div>
          <div style="font-family:'Oswald',sans-serif; font-size:24px; line-height:1.1;">${t.name}</div>
          <div style="font-size:12px; color:var(--muted);">Captain: ${t.captain}</div>
        </div>
        <div class="td-pts-pill">
          <span>${row.pts}</span>
          <small>PTS</small>
        </div>
      </div>

      <div class="td-mini-stats">
        <div><strong>${row.played}</strong><span>Played</span></div>
        <div><strong style="color:#6ee7b7;">${row.won}</strong><span>Won</span></div>
        <div><strong style="color:#fca5a5;">${row.lost}</strong><span>Lost</span></div>
        <div><strong class="${row.nrr >= 0 ? 'nrr-pos' : 'nrr-neg'}">${nrrStr}</strong><span>NRR</span></div>
      </div>

      <div class="td-nrr-box">
        <div class="td-box-title">Net Run Rate (NRR) Calculation</div>
        <div class="td-nrr-line">
          <span>Runs For Rate</span>
          <span>${row.runsFor} ÷ ${row.oversFacedDec.toFixed(3)} ov = <b>${rrFor.toFixed(3)}</b></span>
        </div>
        <div class="td-nrr-line">
          <span>Runs Against Rate</span>
          <span>${row.runsAgainst} ÷ ${row.oversBowledDec.toFixed(3)} ov = <b>${rrAgainst.toFixed(3)}</b></span>
        </div>
        <div class="td-nrr-line td-nrr-total">
          <span>NRR = ${rrFor.toFixed(3)} − ${rrAgainst.toFixed(3)}</span>
          <span class="${row.nrr >= 0 ? 'nrr-pos' : 'nrr-neg'}"><strong>${nrrStr}</strong></span>
        </div>
      </div>

      <div class="td-box-title" style="margin:14px 0 8px;">Matches &amp; Form</div>
      <div class="td-match-list">${matchRows}</div>

      <div class="td-box-title" style="margin:14px 0 8px;">Top Team Performers (MVP)</div>
      <div class="td-players-list">${playersHtml}</div>
    `;
    document.getElementById('teamModal').classList.add('open');
  }

  function closeTeamModal() {
    document.getElementById('teamModal').classList.remove('open');
  }

  document.getElementById('closeTeamModalBtn').addEventListener('click', closeTeamModal);
  document.getElementById('teamModal').addEventListener('click', (e) => {
    if (e.target.id === 'teamModal') closeTeamModal();
  });

  // --- Match Scorecard Modal ---
  function renderTeamScorecard(teamId, bowlingTeamId, runs, wkts, overs, allOut, playerStats) {
    const team = TEAM_BY_ID[teamId];
    const bowlTeam = TEAM_BY_ID[bowlingTeamId];
    if (!team) return '';

    const batters = (playerStats || []).filter((ps) => ps.player.startsWith(`${teamId}::`));
    const bowlers = (playerStats || []).filter((ps) => ps.player.startsWith(`${bowlingTeamId}::`) && oversToDecimal(ps.overs) > 0);

    const batRows = batters.length
      ? batters
          .map((ps) => {
            const pName = ps.player.split('::').slice(1).join('::');
            const sr = ps.balls > 0 ? ((ps.runs / ps.balls) * 100).toFixed(0) : '0';
            return `
              <tr>
                <td class="left-align"><strong>${pName}</strong></td>
                <td class="pts-cell" style="font-size:13px;">${ps.runs}</td>
                <td>${ps.balls}</td>
                <td>${ps.fours}</td>
                <td>${ps.sixes}</td>
                <td>${sr}</td>
              </tr>`;
          })
          .join('')
      : `<tr><td colspan="6" class="empty-state" style="padding:12px;">No individual batting stats recorded.</td></tr>`;

    const bowlRows = bowlers.length
      ? bowlers
          .map((ps) => {
            const pName = ps.player.split('::').slice(1).join('::');
            const ovDec = oversToDecimal(ps.overs);
            const econ = ovDec > 0 ? (ps.runsConceded / ovDec).toFixed(1) : '0.0';
            return `
              <tr>
                <td class="left-align"><strong>${pName}</strong></td>
                <td>${formatOversStr(ps.overs)}</td>
                <td>${ps.runsConceded}</td>
                <td class="pts-cell" style="font-size:13px;">${ps.wickets}</td>
                <td>${econ}</td>
              </tr>`;
          })
          .join('')
      : `<tr><td colspan="5" class="empty-state" style="padding:12px;">No individual bowling stats recorded.</td></tr>`;

    return `
      <div class="sc-innings">
        <div class="sc-innings-head">
          <div style="display:flex; align-items:center; gap:8px;">
            <img src="${team.logo}" alt="${team.name}" class="sc-team-logo" />
            <span>${team.name} Batting</span>
          </div>
          <span class="sc-total">${runs}/${wkts} <small>(${formatOversStr(overs)} ov${allOut ? ', All Out' : ''})</small></span>
        </div>
        <div class="sc-table-wrap">
          <table class="sc-table">
            <thead>
              <tr><th class="left-align">Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>
            </thead>
            <tbody>${batRows}</tbody>
          </table>
        </div>

        <div class="sc-sub-head">${bowlTeam ? bowlTeam.name : 'Opponent'} Bowling</div>
        <div class="sc-table-wrap">
          <table class="sc-table">
            <thead>
              <tr><th class="left-align">Bowler</th><th>Ov</th><th>R</th><th>W</th><th>Econ</th></tr>
            </thead>
            <tbody>${bowlRows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function openScorecardModal(matchId) {
    const f = CFG.fixtures.find((x) => x.id === matchId);
    const m = state.matches[matchId];
    if (!f || !m || m.status === 'upcoming') return;

    const teamAId = f.isFinal ? m.teamA : f.teamA;
    const teamBId = f.isFinal ? m.teamB : f.teamB;
    const tA = TEAM_BY_ID[teamAId];
    const tB = TEAM_BY_ID[teamBId];
    const resText = getMatchResultText(m, tA?.name || 'Team A', tB?.name || 'Team B');
    const motmName = m.motm ? m.motm.split('::').slice(1).join('::') : '';

    document.getElementById('scModalTitle').textContent = `${f.isFinal ? 'Grand Final' : `Match ${f.id}`} • ${f.date}`;
    document.getElementById('scModalBody').innerHTML = `
      <div class="sc-summary-box">
        <div class="sc-result-line">${resText}</div>
        ${motmName ? `<div class="sc-motm-line">⭐ Man of the Match: <strong>${motmName}</strong></div>` : ''}
      </div>
      ${renderTeamScorecard(teamAId, teamBId, m.runsA, m.wktsA, m.oversA, m.allOutA, m.playerStats)}
      ${renderTeamScorecard(teamBId, teamAId, m.runsB, m.wktsB, m.oversB, m.allOutB, m.playerStats)}
    `;
    document.getElementById('scorecardModal').classList.add('open');
  }

  function closeScorecardModal() {
    document.getElementById('scorecardModal').classList.remove('open');
  }

  document.getElementById('closeScModalBtn').addEventListener('click', closeScorecardModal);
  document.getElementById('scorecardModal').addEventListener('click', (e) => {
    if (e.target.id === 'scorecardModal') closeScorecardModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeScorecardModal();
      closeTeamModal();
    }
  });

  // --- Tabs ---
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  loadInitialState();
})();
