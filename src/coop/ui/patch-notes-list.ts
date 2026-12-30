/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * The patch notes (D50): what each update of the co-op site brought, newest first, in words a player reads. Every update
 * adds its entry at the top before it ships: what is new, what works differently, and what got fixed (bug fixes too).
 * @module
 */

/** One update */
export interface PatchNote {
  /** The day it went out, `YYYY-MM-DD` */
  date: string;
  /** What players can do that they could not before */
  new?: readonly string[];
  /** What works differently */
  changed?: readonly string[];
  /** What was broken and is not any more */
  fixed?: readonly string[];
}

export const PATCH_NOTES: readonly PatchNote[] = [
  {
    date: "2026-12-30",
    fixed: [
      'On phones and tablets, the "Report a problem" button no longer covers the D-pad while you pick your starters: pressing Down could open the bug page.',
      "On phones and tablets, the emote and ping buttons are small now: they covered each other, the Chat button and your money in battles.",
    ],
  },
  {
    date: "2026-12-28",
    fixed: [
      'Pressing Space or Enter while you play no longer opens the bug page or the chat: the "Report a problem" and Chat buttons could take the keyboard after Tab or a right click (reported on the bug board).',
    ],
  },
  {
    date: "2026-12-26",
    fixed: [
      "Looking at your team or the settings while your partner chooses in a mystery encounter no longer gets you stuck: the team screen could stay drawn over the next battle, or lock the reward screen so that no button worked.",
    ],
  },
  {
    date: "2026-12-23",
    new: [
      "Updated to PokeRogue 1.12.3.3: Remoraid can learn Take Heart as an egg move again, Siebold's Barbaracle has Tough Claws as it should, and the Beach has new music.",
    ],
    fixed: [
      "Importing your PokeRogue save works in Safari on a Mac: the file you chose could be ignored without a word. The same goes for picking your Infinite Fusion folder.",
      'Pressing a key right after you choose your save file no longer picks "Host a game" and drops the import.',
    ],
  },
  {
    date: "2026-12-19",
    new: [
      "Updated to PokeRogue 1.12.3.2: the Winter 26 event is on until January 5, in co-op too. Shinies are twice as likely and three times as easy to catch, with winter Pokémon, a winter title theme and charms as rewards.",
    ],
  },
  {
    date: "2026-12-18",
    fixed: [
      "Joining through an invite link no longer leaves the title menu drawn over the starter select.",
      "Continuing a saved co-op run, or starting a co-op Challenge run, no longer loses the join code and its Copy code menu.",
    ],
  },
  {
    date: "2026-12-17",
    fixed: [
      "The Winstrates no longer stop after the third battle in co-op: a trainer of a mystery encounter with one Pokémon (like Vicky) gets their second one again.",
    ],
  },
  {
    date: "2026-12-16",
    new: [
      "Rewards for bug reports: a report on the bug page that leads to a fix can earn an Egg Voucher Premium, or for a big bug an Egg Voucher Gold and an egg that hatches shiny. It comes at the title screen, in the browser you sent the report from.",
    ],
    fixed: [
      "The Bug-Type Superfan no longer gives a Lure in co-op, where every battle is a double already: showing off your Bug types gives a random reward of the same rank in its place.",
    ],
  },
  {
    date: "2026-12-15",
    new: [
      "Updated to PokeRogue 1.12.3: the game uses much less memory (sprites and sounds it no longer needs are unloaded, and music streams in), a new Uninterrupted Music setting in Settings > Audio keeps the biome music playing through trainer battles, the Special Order ability, and Xerneas changes form without a message. Its balance changes come too: egg moves and passives, the Pokémon Champions move changes, a stronger Toxic Boost, and evolution items from wave 11.",
    ],
    changed: [
      'When your game and your partner\'s stop matching and the wave reloads, each game now sends the other what it did, and your log says exactly where the two split. If it happens to you, a "Report a problem" from either player now tells us much more.',
    ],
    fixed: [
      "Teaching a TM to your partner's Pokémon no longer gets them stuck when they had Check Team open at that moment: the question of which move to forget now shows up and can be answered.",
      "PokeRogue 1.12.3's fixes: multi-hit moves stop when their user faints, Fusion Bolt no longer does no damage when its partner switches out, Shell Bell after Future Sight, Gorilla Tactics can be suppressed, and Protosynthesis and Quark Drive boost the right stat.",
    ],
  },
  {
    date: "2026-12-14",
    new: [
      "Always Double Battles, for single player: turn it on in Settings > Experimental and every battle of your solo runs is a double battle, like co-op. Wild Pokémon, trainers, your rival, gym leaders and the boss waves (two of yours against the boss); a trainer who normally fights alone sends out two Pokémon at once. Mystery Encounters stay as they are. Thanks for the idea!",
    ],
    changed: [
      "Save and Quit in co-op no longer saves your account in the middle of a wave: Continue plays the wave again from its start, so what that wave gives is earned once.",
      "Names on the bug board use the letters A to Z (accents are fine) and digits, so nobody can pass for the developer with look-alike letters.",
      "The bug board shows a green Fixed mark on reports the developer has fixed.",
    ],
    fixed: [
      "Tatsugiri jumping into Dondozo's mouth (Commander) no longer freezes the game.",
      "Hitting a Substitute no longer freezes the game: any move that hit the doll (for example right after someone used Substitute) froze the battle (reported on the bug board).",
      "The reward screen no longer freezes or goes black when you move up or down from the Trade button (with a controller or the keyboard; reported on the bug board).",
      "A catch, its candy or vouchers are no longer earned twice when a wave is played again after a reconnect, a retry or a desync.",
      "Vouchers paid at the end of a Hardcore or Challenge run are saved right away: closing the game on the line that tells you no longer loses them.",
      "The Hardcore setup screen no longer leaves a player stuck when the host leaves, or loses the connection just as they press Start.",
      "In a game of three, a player who rejoins mid-wave no longer slows every decision for the others, and one player flooding the chat can no longer knock the host offline.",
      "The host no longer hears an error sound or sees 'Too late' when a partner's late choice on the reward or trade screen is refused.",
      "After Dark Deal, a player can no longer give away their last Pokémon.",
      "Your account is saved even when the browser's storage was full at first.",
      "The host now checks the partner's starters: a modified game can no longer bring Pokémon for free or ones that do not exist, or end everyone's session.",
    ],
  },
  {
    date: "2026-12-12",
    changed: [
      "The co-op server's room count now also notes the kind of run a room is for (Classic, Endless, Challenge or Hardcore), so we can see which modes you enjoy. Still nothing about who you are: no names, addresses or game data.",
    ],
    fixed: [
      "A Hardcore run stays a Hardcore run after Play again and after Continue: same toggles, new buffs, cash-outs at waves 50, 100 and 150, and no retry. Before, both turned it into a plain Challenge run. A Hardcore run you saved before this update continues as Hardcore too (if it has Enemies Hit Harder, Stronger Enemies or Leaner Rewards on), and the menu says Continue (Hardcore).",
    ],
  },
  {
    date: "2026-12-10",
    new: [
      "Bug reports have their own page: Report a problem opens it in a new tab. Write what happened, choose whether your game log goes with it (only the developer can read logs), and see other players' reports and reply to them. One report every 6 hours; add to yours with replies.",
    ],
    fixed: [
      "Hosting after picking a save file no longer gets stuck: a Challenge run opens its challenge screen, and a Classic or Endless run shows the join code with Copy code (reported on the bug board).",
    ],
  },
  {
    date: "2026-12-09",
    fixed: [
      "In a co-op Challenge or Hardcore run, a Pokémon that evolves into something the challenge forbids now leaves the field even when its player has nothing else allowed: the partner sends one in, as after a faint.",
    ],
  },
  {
    date: "2026-12-06",
    new: [
      "Hardcore Mode (Host a game > Hardcore): once everyone has joined, the host flips toggles while everyone watches live. The game's challenges, plus Enemies Hit Harder, Stronger Enemies and Leaner Rewards. Every 2 toggles give the team a random buff. After waves 50, 100 and 150 the host can cash out for Egg Vouchers for everyone, or continue for double. A wipe gives nothing, and there is no retry.",
      "A thank-you gift, since so many of you play co-op: until the end of 2026, everyone who opens the game gets 3 Egg Vouchers and a Golden Egg Voucher, once per account.",
      "Point at the eye on an HP box to see what it does (Hide, or Show when the box is away). The first co-op battle also says it once in the chat.",
    ],
  },
  {
    date: "2026-11-30",
    new: [
      "Experimental: a new settings tab where new fun things start out, each off until you turn it on.",
      "Infinite Fusion Sprites (Settings > Experimental): if you have Pokémon Infinite Fusion on your computer, turn it on and pick its folder, or a folder it is in (the picker opens in Downloads). Fused Pokémon of the first two generations are then drawn with that game's sprites, read from your folder. Hover the fusion icon on a Pokémon's summary to see who drew it.",
      "With the Windows pack there is no folder to pick: the game finds Infinite Fusion by itself in your Downloads, Desktop or Documents, or next to the pack's folder. Its files stay on your PC; your friend never gets them.",
    ],
    changed: [
      "When the settings tabs don't all fit across the top, the ones around the open tab show, and the buttons at both ends go on to the others.",
    ],
    fixed: [
      "The game speed keys no longer change the speed while the Co-op settings tab is open.",
      "The previous and next tab buttons (F and R, or a gamepad's bumpers) work in the Co-op settings tab too.",
    ],
  },
  {
    date: "2026-11-28",
    new: [
      "Click & Tap Controls (Settings > General): play with the mouse or by tapping. Point at an option to pick it, click to choose, right click to go back, hold to open the menu or to see a Pokémon's stats on its HP box, and scroll long lists with the wheel.",
      "Mouse Highlight: how the option under the mouse is marked. Corners (the default), Long, Pulse, Classic, Glow or Bar.",
      "Mouse Cursor: the game's own pointer, on the whole page: an arrow, a Poké Ball or a glove. System brings back your computer's.",
      "Patch Notes: this list. Every update adds what is new and what got fixed.",
      "Invite link: when you host on the website, Copy invite link gives you a link that opens the game for your friend with the join code filled in.",
    ],
    fixed: [
      "Patch Notes no longer covers the Source link at the bottom left of the title screen.",
      "The mouse wheel scrolls the Pokémon in the starter select, and long lists on the party screen, such as moves to remember.",
    ],
  },
  {
    date: "2026-11-27",
    new: [
      "Trade Evolutions (Settings > Co-op, off by default, the host's choice): a Pokémon that evolves by trading, such as Kadabra, Machoke, Graveler or Haunter, evolves when you trade it to your partner. Those that need a held item still evolve with their item.",
    ],
  },
  {
    date: "2026-11-24",
    fixed: ["The game installed as an app (Install or Add to Home Screen) opens the game instead of another page."],
  },
  {
    date: "2026-11-23",
    changed: ["Updated to PokéRogue 1.12.2.8."],
    fixed: ["Importing a save made on a newer version of PokéRogue now says that it can still be imported."],
  },
  {
    date: "2026-11-22",
    fixed: [
      "After eggs hatch in co-op, the game waits until everyone has closed their egg summary, and shows who is still looking.",
    ],
  },
  {
    date: "2026-11-20",
    fixed: ["After a co-op challenge run is won, the voucher messages show on screen instead of over a black screen."],
  },
  {
    date: "2026-11-13",
    new: [
      "A Co-op tab in the settings: choose what you see of co-op, such as your partner's move tags, target pointers, and ping and emote bubbles.",
      "Two tabs of the same browser are told that they share one save.",
    ],
    changed: ["Updated to PokéRogue 1.12.2.7.", "The offer to back up your save comes less often."],
    fixed: ["Going back to the title screen from the starter select no longer leaves parts of it on screen."],
  },
];
