import { parseScenario, type Scenario } from '../../src/core';
import conversation from './conversation.json';
import firstContact from './first-contact.json';
import humorSuppression from './humor-suppression.json';
import musicSession from './music-session.json';
import idleNoSpam from './idle-no-spam.json';
import personalityReel from './personality-reel.json';
import privacyStop from './privacy-stop.json';
import rareReel from './rare-reel.json';
import seasonsReel from './seasons-reel.json';
import signsAndSymbols from './signs-and-symbols.json';

/** Scripted (mock) scenario fixtures, validated at load. */
export const SCENARIOS: Scenario[] = [firstContact, personalityReel, rareReel, seasonsReel, signsAndSymbols, conversation, musicSession, humorSuppression, privacyStop, idleNoSpam].map((s) => parseScenario(s));
