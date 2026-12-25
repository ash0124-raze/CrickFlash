import { GoogleGenAI } from '@google/genai';
import { AppConfig } from '../config.js';
import { formatDeterministicCommentarySeed } from '../db/seed.js';
import { BallRecord, InningsSummarySnapshot, MatchFactSheet } from '../types.js';

const OBSCENE_PATTERNS: RegExp[] = [
  /\bf+[\W_]*u+[\W_]*c+[\W_]*k+/i,
  /\bs+[\W_]*h+[\W_]*i+[\W_]*t+/i,
  /\bb+[\W_]*i+[\W_]*t+[\W_]*c+[\W_]*h+/i,
  /\ba+[\W_]*s+[\W_]*s+[\W_]*h+[\W_]*o+[\W_]*l+[\W_]*e+/i,
  /\bb+[\W_]*a+[\W_]*s+[\W_]*t+[\W_]*a+[\W_]*r+[\W_]*d+/i,
  /\bc+[\W_]*u+[\W_]*n+[\W_]*t+/i,
  /\bm+o+t+h+e+r+[\W_]*f+u+c+k+/i,
  /\bw+h+o+r+e+\b/i,
  /\bs+l+u+t+\b/i,
  /\b(kys|kill yourself|go die|hope you die|i will kill you|shoot you)\b/i,
  /\b(chutiya|madarchod|bhenchod|harami|kamina|bhosdike|gaandu|randi)\b/i,
  /\b(nigger|nigga|faggot|retard|retarded|terrorist|scumbag)\b/i,
  /\byou\s+are\s+(?:an?\s+)?(?:idiot|moron|loser|trash|garbage|pathetic|stupid)\b/i,
  /\bshut\s+(?:the\s+hell\s+)?up\s+(?:idiot|moron|fool)\b/i,
];

function normalizeForModeration(input: string): string {
  return input
    .toLowerCase()
    .replace(/@/g, 'a')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/\$/g, 's')
    .replace(/!/g, 'i');
}

function collectAllowedNumbers(factSheet: MatchFactSheet): Set<string> {
  const allowed = new Set<string>(['0', '1', '2', '3', '4', '6', '10']);
  const json = JSON.stringify(factSheet);
  const matches = json.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const token of matches) {
    allowed.add(token);
    if (token.includes('.')) {
      const [whole, frac] = token.split('.');
      allowed.add(whole);
      allowed.add(frac);
      allowed.add(String(Number(token)));
    } else {
      allowed.add(String(Number(token)));
    }
  }
  return allowed;
}

function hasOnlyGroundedNumbers(text: string, allowed: Set<string>): boolean {
  const found = text.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  for (const num of found) {
    const normalized = String(Number(num));
    if (!allowed.has(num) && !allowed.has(normalized)) {
      return false;
    }
  }
  return true;
}

export class AiService {
  private geminiClient: GoogleGenAI | null = null;

  constructor(private readonly config: AppConfig) {
    if (config.geminiApiKey) {
      this.geminiClient = new GoogleGenAI({ apiKey: config.geminiApiKey });
    }
  }

  private hasExternalLlm(): boolean {
    if (this.config.llmProvider === 'gemini' && this.geminiClient) return true;
    if (this.config.llmProvider === 'groq' && this.config.groqApiKey) return true;
    if (this.config.llmProvider === 'openrouter' && this.config.openrouterApiKey) return true;
    return false;
  }

  private async callLlmText(
    systemInstruction: string,
    userPrompt: string,
    timeoutMs = 2500
  ): Promise<string | null> {
    if (!this.hasExternalLlm()) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (this.config.llmProvider === 'gemini' && this.geminiClient) {
        const result = await Promise.race([
          this.geminiClient.models.generateContent({
            model: this.config.geminiModel,
            contents: userPrompt,
            config: {
              systemInstruction,
            },
          }),
          new Promise<never>((_, reject) => {
            controller.signal.addEventListener('abort', () => reject(new Error('LLM timeout')));
          }),
        ]);
        const text = result.text?.trim();
        return text || null;
      }

      if (this.config.llmProvider === 'groq' && this.config.groqApiKey) {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.config.groqApiKey}`,
          },
          body: JSON.stringify({
            model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
            temperature: 0.2,
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: userPrompt },
            ],
          }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        return data.choices?.[0]?.message?.content?.trim() || null;
      }

      if (this.config.llmProvider === 'openrouter' && this.config.openrouterApiKey) {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.config.openrouterApiKey}`,
          },
          body: JSON.stringify({
            model: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
            temperature: 0.2,
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: userPrompt },
            ],
          }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        return data.choices?.[0]?.message?.content?.trim() || null;
      }

      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async generateBallCommentary(ball: BallRecord): Promise<string> {
    const ballOnlyData = {
      innings: ball.innings,
      overs: ball.overs,
      batter: ball.batter,
      bowler: ball.bowler,
      runsOffBat: ball.runsOffBat,
      extras: ball.extras,
      extraType: ball.extraType,
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      dismissedBatter: ball.dismissedBatter,
      shot: ball.shot,
      teamRuns: ball.teamRuns,
      teamWickets: ball.teamWickets,
    };

    const deterministic = this.buildVariedCommentary(ball);

    if (!this.hasExternalLlm() || this.config.geminiCommentaryMode === 'off') {
      return deterministic;
    }

    if (this.config.geminiCommentaryMode === 'highlights') {
      const isHighlight =
        ball.isWicket ||
        ball.runsOffBat >= 4 ||
        (ball.isLegal && ball.legalBallsInnings % 6 === 0);
      if (!isHighlight) {
        return deterministic;
      }
    }

    const llmLine = await this.callLlmText(
      'You are a concise cricket broadcaster. Write exactly ONE vivid line of live commentary using ONLY facts in the provided ball JSON. Never invent player history, career totals, or numbers not in the ball JSON.',
      `Ball data: ${JSON.stringify(ballOnlyData)}`,
      2200
    );

    if (!llmLine) return deterministic;
    const singleLine = llmLine.replace(/\s+/g, ' ').slice(0, 220);

    // Numeric grounding verification against ball data only
    const allowedNums = new Set<string>(['0', '1', '2', '3', '4', '6']);
    const tokens = JSON.stringify(ballOnlyData).match(/\d+(?:\.\d+)?/g) ?? [];
    for (const t of tokens) {
      allowedNums.add(t);
      if (t.includes('.')) {
        const [w, f] = t.split('.');
        allowedNums.add(w);
        allowedNums.add(f);
      }
    }
    if (!hasOnlyGroundedNumbers(singleLine, allowedNums)) {
      return deterministic;
    }
    return singleLine;
  }

  private buildVariedCommentary(ball: BallRecord): string {
    const v = ball.seq % 3;
    if (ball.isWicket) {
      const variants = [
        `${ball.overs} OUT! ${ball.bowler} strikes — ${ball.dismissedBatter || ball.batter} is ${ball.wicketType || 'dismissed'} (${ball.shot}). Score ${ball.teamRuns}/${ball.teamWickets}.`,
        `${ball.overs} HUGE WICKET! ${ball.bowler} gets ${ball.dismissedBatter || ball.batter} (${ball.wicketType || 'out'}) as ${ball.shot}.`,
        `${ball.overs} Breakthrough for ${ball.bowler}! ${ball.dismissedBatter || ball.batter} departs (${ball.wicketType || 'out'}), ${ball.teamRuns}/${ball.teamWickets}.`,
      ];
      return variants[v];
    }
    if (ball.extraType === 'wide') {
      return `${ball.overs} Wide called! ${ball.bowler} strays down the channel, ${ball.extras} extra run to the total (${ball.teamRuns}/${ball.teamWickets}).`;
    }
    if (ball.extraType === 'noball') {
      return `${ball.overs} NO BALL by ${ball.bowler}! ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} added (${ball.shot}).`;
    }
    if (ball.runsOffBat === 6) {
      const variants = [
        `${ball.overs} SIX! ${ball.batter} launches ${ball.bowler} with a ${ball.shot}!`,
        `${ball.overs} MAXIMUM! Clean strike from ${ball.batter} off ${ball.bowler} — ${ball.shot}!`,
        `${ball.overs} Into the stands! ${ball.batter} hammers ${ball.bowler} for 6 (${ball.shot}).`,
      ];
      return variants[v];
    }
    if (ball.runsOffBat === 4) {
      const variants = [
        `${ball.overs} FOUR! ${ball.batter} pierces the field off ${ball.bowler} — ${ball.shot}.`,
        `${ball.overs} Boundary! Cracker from ${ball.batter} against ${ball.bowler} (${ball.shot}).`,
        `${ball.overs} Racing away for FOUR! ${ball.batter} punishes ${ball.bowler} with a ${ball.shot}.`,
      ];
      return variants[v];
    }
    if (ball.runsOffBat === 0) {
      return formatDeterministicCommentarySeed(ball);
    }
    return `${ball.overs} ${ball.bowler} to ${ball.batter}, ${ball.runsOffBat} run${ball.runsOffBat > 1 ? 's' : ''} — ${ball.shot} (${ball.teamRuns}/${ball.teamWickets}).`;
  }

  async moderateChatMessage(text: string): Promise<{ allowed: boolean; reason?: string }> {
    const normalized = normalizeForModeration(text);
    for (const pattern of OBSCENE_PATTERNS) {
      if (pattern.test(text) || pattern.test(normalized)) {
        return {
          allowed: false,
          reason: 'Message blocked by AI moderation: abusive, hateful, or harassing language is not permitted.',
        };
      }
    }

    if (this.hasExternalLlm()) {
      const verdict = await this.callLlmText(
        'You are a strict live sports chat moderator. Allow enthusiastic cricket banter, criticism of shots/bowling, and team cheering. Block personal abuse, slurs, hate speech, threats, profanity, or harassment. Respond ONLY with JSON: {"allowed": true|false, "reason": "short reason"}.',
        `Message: ${JSON.stringify(text)}`,
        2000
      );
      if (verdict) {
        try {
          const jsonMatch = verdict.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]) as { allowed?: boolean; reason?: string };
            if (parsed.allowed === false) {
              return {
                allowed: false,
                reason: parsed.reason || 'Message blocked by AI moderation.',
              };
            }
          }
        } catch {
          // ignore malformed LLM JSON and proceed with Tier 1 pass
        }
      }
    }

    return { allowed: true };
  }

  async answerMatchQuestion(
    question: string,
    factSheet: MatchFactSheet
  ): Promise<{ answer: string; grounded: boolean; refused: boolean }> {
    const trimmed = question.trim();
    if (!trimmed) {
      return {
        answer: 'Please ask a specific question about the current match.',
        grounded: true,
        refused: true,
      };
    }

    const q = trimmed.toLowerCase();

    // 1. Refuse questions clearly outside the stored match dataset
    const outOfScopeReason = this.detectOutOfScopeReason(q, factSheet);
    if (outOfScopeReason) {
      return {
        answer: outOfScopeReason,
        grounded: true,
        refused: true,
      };
    }

    // 2. Try exact deterministic grounded resolver first
    const deterministic = this.resolveGroundedAnswer(q, factSheet);

    // 3. If an external LLM is configured, synthesize a natural response ONLY from factSheet and verify every number
    if (this.hasExternalLlm()) {
      const llmReply = await this.callLlmText(
        [
          'You are "Ask the match" on CrickFlash.',
          'STRICT GROUNDING RULES:',
          '1. Answer ONLY using facts and numbers explicitly present in MATCH_DATA.',
          '2. NEVER invent, estimate, extrapolate, or recall external statistics, career totals, weather, or predictions.',
          '3. If MATCH_DATA does not contain enough information to answer the question, respond starting with "REFUSE:" explaining what data is not stored.',
          '4. Keep answers concise (1-3 sentences) and cite exact figures from MATCH_DATA.',
        ].join('\n'),
        `MATCH_DATA:\n${JSON.stringify(factSheet)}\n\nQUESTION: ${trimmed}`,
        4500
      );

      if (llmReply) {
        if (llmReply.startsWith('REFUSE:')) {
          return {
            answer: llmReply.replace(/^REFUSE:\s*/i, '').trim(),
            grounded: true,
            refused: true,
          };
        }
        const allowedNumbers = collectAllowedNumbers(factSheet);
        if (hasOnlyGroundedNumbers(llmReply, allowedNumbers)) {
          return {
            answer: llmReply,
            grounded: true,
            refused: false,
          };
        }
        // If LLM hallucinated any ungrounded number, fall back safely!
      }
    }

    if (deterministic) {
      return deterministic;
    }

    return {
      answer:
        'I cannot verify that from the stored match data. Try asking about the current score, top scorer, top wicket-taker, batting or bowling figures, run rate, target, overs, or latest ball.',
      grounded: true,
      refused: true,
    };
  }

  private detectOutOfScopeReason(q: string, factSheet: MatchFactSheet): string | null {
    const externalPatterns: Array<[RegExp, string]> = [
      [
        /\b(career|all[\s-]?time|odi|test\s+match|world\s+cup|20\d{2}|19\d{2}|last\s+season|last\s+year|ipl\s+\d+|previous\s+match|historical|ever\s+scored)\b/i,
        'I cannot answer historical, career, or external tournament questions because only deliveries and statistics from this live match are stored in the database.',
      ],
      [
        /\b(weather|rain|temperature|humidity|forecast|wind|crowd|attendance|ticket|salary|net\s+worth|wife|married|age|birthday|height|jersey|umpire|referee|coach)\b/i,
        'I cannot answer that because off-field, weather, biographical, and officiating details are not stored in the match data.',
      ],
      [
        /\b(will\s+win|who\s+will|going\s+to\s+win|predict|prediction|odds|chances|probability|next\s+ball\s+be|final\s+score\s+be|century\s+today)\b/i,
        'I cannot predict future outcomes or match probabilities because I only report verified facts from recorded deliveries.',
      ],
    ];

    for (const [pattern, reason] of externalPatterns) {
      if (pattern.test(q)) return reason;
    }

    // Check if question explicitly asks about a famous player not present in this match
    const knownExternalNames = [
      'tendulkar',
      'dhoni',
      'williamson',
      'root',
      'babar',
      'afridi',
      'messi',
      'ronaldo',
      'gayle',
      'devilliers',
      'ab de villiers',
      'warner',
      'rashid khan',
    ];
    const allMatchNames = new Set<string>();
    for (const b of factSheet.innings1.battingCard) allMatchNames.add(b.name.toLowerCase());
    for (const bw of factSheet.innings1.bowlingCard) allMatchNames.add(bw.name.toLowerCase());
    if (factSheet.innings2) {
      for (const b of factSheet.innings2.battingCard) allMatchNames.add(b.name.toLowerCase());
      for (const bw of factSheet.innings2.bowlingCard) allMatchNames.add(bw.name.toLowerCase());
    }
    const allNamesJoined = Array.from(allMatchNames).join(' ');

    for (const ext of knownExternalNames) {
      if (q.includes(ext) && !allNamesJoined.includes(ext)) {
        return `I cannot provide stats for "${ext}" because no deliveries involving that player exist in this match's stored records.`;
      }
    }

    return null;
  }

  private resolveGroundedAnswer(
    q: string,
    factSheet: MatchFactSheet
  ): { answer: string; grounded: boolean; refused: boolean } | null {
    const activeInnings = factSheet.innings2 ?? factSheet.innings1;

    if (factSheet.totalBallsRecorded === 0) {
      return {
        answer: `No deliveries have been bowled yet in ${factSheet.title} at ${factSheet.venue}.`,
        grounded: true,
        refused: false,
      };
    }

    // Specific over lookup ("over 2", "2nd over")
    const overMatch = q.match(/\bover\s+(\d+)\b/i);
    if (overMatch) {
      const ov = Number(overMatch[1]);
      const inn = q.includes('innings 1') || q.includes('first innings')
        ? factSheet.innings1
        : q.includes('innings 2') || q.includes('second innings')
        ? factSheet.innings2
        : activeInnings;
      if (!inn || inn.overTotals[ov] === undefined) {
        return {
          answer: `I do not have recorded data for over ${ov} in that innings yet.`,
          grounded: true,
          refused: true,
        };
      }
      return {
        answer: `Innings ${inn.innings}, Over ${ov} (${inn.battingTeam}) produced ${inn.overTotals[ov]} runs.`,
        grounded: true,
        refused: false,
      };
    }

    // Top scorer / leading batter
    if (/\b(top\s+scorer|highest\s+scorer|most\s+runs|leading\s+run|best\s+batsman|best\s+batter)\b/i.test(q)) {
      const allBatters = [
        ...factSheet.innings1.battingCard.map((b) => ({ ...b, team: factSheet.innings1.battingTeam, innings: 1 })),
        ...(factSheet.innings2?.battingCard.map((b) => ({ ...b, team: factSheet.innings2!.battingTeam, innings: 2 })) ?? []),
      ].sort((a, b) => b.runs - a.runs || a.balls - b.balls);

      if (allBatters.length === 0) {
        return { answer: 'No batting figures are recorded yet.', grounded: true, refused: true };
      }
      const top = allBatters[0];
      const tied = allBatters.filter((b) => b.runs === top.runs);
      if (tied.length > 1) {
        const names = tied.map((t) => `${t.name} (${t.runs} off ${t.balls} balls)`).join(' and ');
        return {
          answer: `The top scorers are tied at ${top.runs} runs: ${names}.`,
          grounded: true,
          refused: false,
        };
      }
      return {
        answer: `The top scorer is ${top.name} (${top.team}, Innings ${top.innings}) with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`,
        grounded: true,
        refused: false,
      };
    }

    // Top wicket-taker / best bowler
    if (/\b(top\s+wicket|most\s+wickets|best\s+bowler|leading\s+wicket|top\s+bowler)\b/i.test(q)) {
      const allBowlers = [
        ...factSheet.innings1.bowlingCard.map((bw) => ({ ...bw, team: factSheet.innings1.bowlingTeam, innings: 1 })),
        ...(factSheet.innings2?.bowlingCard.map((bw) => ({ ...bw, team: factSheet.innings2!.bowlingTeam, innings: 2 })) ?? []),
      ].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);

      if (allBowlers.length === 0) {
        return { answer: 'No bowling figures are recorded yet.', grounded: true, refused: true };
      }
      const best = allBowlers[0];
      return {
        answer: `The leading wicket-taker is ${best.name} (${best.team}, Innings ${best.innings}) with ${best.wickets} wicket${best.wickets === 1 ? '' : 's'} for ${best.runsConceded} runs in ${best.overs} overs (economy ${best.economy}).`,
        grounded: true,
        refused: false,
      };
    }

    // Specific player lookup (match last name or full name)
    const allBat = [
      ...factSheet.innings1.battingCard.map((b) => ({ ...b, team: factSheet.innings1.battingTeam, innings: 1 })),
      ...(factSheet.innings2?.battingCard.map((b) => ({ ...b, team: factSheet.innings2!.battingTeam, innings: 2 })) ?? []),
    ];
    const allBowl = [
      ...factSheet.innings1.bowlingCard.map((bw) => ({ ...bw, team: factSheet.innings1.bowlingTeam, innings: 1 })),
      ...(factSheet.innings2?.bowlingCard.map((bw) => ({ ...bw, team: factSheet.innings2!.bowlingTeam, innings: 2 })) ?? []),
    ];

    for (const batter of allBat) {
      const parts = batter.name.toLowerCase().split(/[\s.]+/).filter((p) => p.length >= 3);
      if (q.includes(batter.name.toLowerCase()) || parts.some((p) => new RegExp(`\\b${p}\\b`, 'i').test(q))) {
        const status = batter.out ? `out (${batter.dismissal})` : batter.onStrike ? 'not out (on strike)' : 'not out';
        const bowlMatch = allBowl.find((bw) => bw.name === batter.name);
        const bowlNote = bowlMatch
          ? ` With the ball: ${bowlMatch.wickets}/${bowlMatch.runsConceded} in ${bowlMatch.overs} overs.`
          : '';
        return {
          answer: `${batter.name} (${batter.team}, Innings ${batter.innings}): ${batter.runs} runs off ${batter.balls} balls (${batter.fours} fours, ${batter.sixes} sixes, SR ${batter.strikeRate}), ${status}.${bowlNote}`,
          grounded: true,
          refused: false,
        };
      }
    }

    for (const bowler of allBowl) {
      const parts = bowler.name.toLowerCase().split(/[\s.]+/).filter((p) => p.length >= 3);
      if (q.includes(bowler.name.toLowerCase()) || parts.some((p) => new RegExp(`\\b${p}\\b`, 'i').test(q))) {
        return {
          answer: `${bowler.name} (${bowler.team}, Innings ${bowler.innings}): ${bowler.overs} overs, ${bowler.maidens} maidens, ${bowler.runsConceded} runs conceded, ${bowler.wickets} wicket${bowler.wickets === 1 ? '' : 's'} (economy ${bowler.economy}).`,
          grounded: true,
          refused: false,
        };
      }
    }

    // Target / chase
    if (/\b(target|need|needed|chase|required)\b/i.test(q)) {
      if (factSheet.currentInnings === 1 || factSheet.target === null) {
        return {
          answer: `Innings 1 is still in progress (${factSheet.innings1.battingTeam} is ${factSheet.innings1.runs}/${factSheet.innings1.wickets} in ${factSheet.innings1.overs} overs), so a target has not been set yet.`,
          grounded: true,
          refused: false,
        };
      }
      return {
        answer: `${factSheet.battingTeam} needs ${factSheet.runsNeeded} more runs from ${factSheet.ballsRemaining} legal balls to reach the target of ${factSheet.target} (current score ${activeInnings.runs}/${activeInnings.wickets} in ${activeInnings.overs} overs).`,
        grounded: true,
        refused: false,
      };
    }

    // Highest over
    if (/\b(highest\s+over|biggest\s+over|most\s+expensive\s+over)\b/i.test(q) && factSheet.highestOver) {
      return {
        answer: `The highest-scoring over so far is Over ${factSheet.highestOver.over} of Innings ${factSheet.highestOver.innings} with ${factSheet.highestOver.runs} runs.`,
        grounded: true,
        refused: false,
      };
    }

    // Boundaries / sixes / fours / extras
    if (/\b(six|sixes|four|fours|boundar|extra|extras)\b/i.test(q)) {
      const totalFours = factSheet.innings1.fours + (factSheet.innings2?.fours ?? 0);
      const totalSixes = factSheet.innings1.sixes + (factSheet.innings2?.sixes ?? 0);
      const totalExtras = factSheet.innings1.extras + (factSheet.innings2?.extras ?? 0);
      return {
        answer: `Across the recorded match data: ${totalFours} fours, ${totalSixes} sixes, and ${totalExtras} extras have been recorded (current innings: ${activeInnings.fours} fours, ${activeInnings.sixes} sixes, ${activeInnings.extras} extras).`,
        grounded: true,
        refused: false,
      };
    }

    // Last ball
    if (/\b(last\s+ball|latest\s+ball|previous\s+ball|last\s+delivery)\b/i.test(q) && factSheet.lastBall) {
      const lb = factSheet.lastBall;
      return {
        answer: `Ball #${lb.seq} (${lb.overs} overs): ${lb.bowler} to ${lb.batter} — ${lb.isWicket ? `WICKET (${lb.wicketType})` : `${lb.totalRuns} run(s)`}, ${lb.shot}. Score: ${lb.teamRuns}/${lb.teamWickets}.`,
        grounded: true,
        refused: false,
      };
    }

    // Current batters / bowler
    if (/\b(who\s+is\s+batting|batters|crease|striker|who\s+is\s+bowling|current\s+bowler)\b/i.test(q)) {
      const notOut = activeInnings.battingCard.filter((b) => !b.out);
      const curBowl = activeInnings.bowlingCard.find((bw) => bw.currentBowler) ?? activeInnings.bowlingCard[activeInnings.bowlingCard.length - 1];
      const batText = notOut.map((b) => `${b.name} (${b.runs}* off ${b.balls})`).join(' & ');
      return {
        answer: `${activeInnings.battingTeam} batters at the crease: ${batText || 'none'}. Current bowler: ${curBowl ? `${curBowl.name} (${curBowl.wickets}/${curBowl.runsConceded} in ${curBowl.overs} ov)` : 'N/A'}.`,
        grounded: true,
        refused: false,
      };
    }

    // Score / run rate / wickets / overs / status / result / venue
    if (/\b(score|runs|wickets|overs|run\s+rate|crr|status|winner|result|won|venue|where|playing)\b/i.test(q)) {
      const base = `${factSheet.title} at ${factSheet.venue}: ${activeInnings.battingTeam} ${activeInnings.runs}/${activeInnings.wickets} in ${activeInnings.overs} overs (CRR ${activeInnings.runRate}).`;
      const extra = factSheet.resultText
        ? ` Result: ${factSheet.resultText}.`
        : factSheet.target !== null
        ? ` Target: ${factSheet.target} (${factSheet.runsNeeded} needed from ${factSheet.ballsRemaining} balls).`
        : '';
      return {
        answer: `${base}${extra}`,
        grounded: true,
        refused: false,
      };
    }

    return null;
  }

  async generateInningsSummary(
    factSheet: MatchFactSheet,
    innings: 1 | 2
  ): Promise<{ summaryText: string; highlights: [string, string, string] }> {
    const snap: InningsSummarySnapshot =
      innings === 2 && factSheet.innings2 ? factSheet.innings2 : factSheet.innings1;

    const topBatter = [...snap.battingCard].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    const bestBowler = [...snap.bowlingCard].sort(
      (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
    )[0];

    let bestOverNum = 1;
    let bestOverRuns = 0;
    for (const [ov, r] of Object.entries(snap.overTotals)) {
      if (r >= bestOverRuns) {
        bestOverRuns = r;
        bestOverNum = Number(ov);
      }
    }

    const fallbackHighlights: [string, string, string] = [
      topBatter
        ? `Top Knock: ${topBatter.name} led ${snap.battingTeam} with ${topBatter.runs} runs off ${topBatter.balls} balls (${topBatter.fours} fours, ${topBatter.sixes} sixes).`
        : `${snap.battingTeam} posted ${snap.runs}/${snap.wickets} in ${snap.overs} overs.`,
      bestBowler
        ? `Bowling Impact: ${bestBowler.name} returned ${bestBowler.wickets}/${bestBowler.runsConceded} across ${bestBowler.overs} overs (Econ ${bestBowler.economy}).`
        : `${snap.bowlingTeam} conceded ${snap.extras} extras during the innings.`,
      `Momentum Over: Over ${bestOverNum} yielded ${bestOverRuns} runs; innings finished with ${snap.fours} fours and ${snap.sixes} sixes at ${snap.runRate} RPO.`,
    ];

    const fallbackSummary =
      innings === 1
        ? `${snap.battingTeam} finished Innings 1 at ${snap.runs}/${snap.wickets} (${snap.overs} overs, RR ${snap.runRate}), setting ${snap.bowlingTeam} a target of ${snap.runs + 1}.`
        : `${snap.battingTeam} finished Innings 2 at ${snap.runs}/${snap.wickets} (${snap.overs} overs, RR ${snap.runRate}). ${factSheet.resultText ?? ''}`.trim();

    if (!this.hasExternalLlm()) {
      return { summaryText: fallbackSummary, highlights: fallbackHighlights };
    }

    const llmRaw = await this.callLlmText(
      'Summarize the completed cricket innings using ONLY numbers in INNINGS_DATA. Return strict JSON: {"summaryText":"...", "highlights":["...", "...", "..."]} with exactly 3 highlights.',
      `INNINGS_DATA: ${JSON.stringify({
        innings,
        battingTeam: snap.battingTeam,
        bowlingTeam: snap.bowlingTeam,
        runs: snap.runs,
        wickets: snap.wickets,
        overs: snap.overs,
        runRate: snap.runRate,
        fours: snap.fours,
        sixes: snap.sixes,
        extras: snap.extras,
        topBatter,
        bestBowler,
        bestOverNum,
        bestOverRuns,
        resultText: factSheet.resultText,
      })}`,
      3500
    );

    if (llmRaw) {
      try {
        const match = llmRaw.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as { summaryText?: string; highlights?: string[] };
          if (
            parsed.summaryText &&
            Array.isArray(parsed.highlights) &&
            parsed.highlights.length === 3
          ) {
            const allowed = collectAllowedNumbers(factSheet);
            const combined = `${parsed.summaryText} ${parsed.highlights.join(' ')}`;
            if (hasOnlyGroundedNumbers(combined, allowed)) {
              return {
                summaryText: parsed.summaryText.trim(),
                highlights: [
                  String(parsed.highlights[0]).trim(),
                  String(parsed.highlights[1]).trim(),
                  String(parsed.highlights[2]).trim(),
                ],
              };
            }
          }
        }
      } catch {
        // fall back safely
      }
    }

    return { summaryText: fallbackSummary, highlights: fallbackHighlights };
  }
}
