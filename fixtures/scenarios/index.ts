import { parseScenario, type Scenario } from '../../src/core';
import firstContact from './first-contact.json';
import humorSuppression from './humor-suppression.json';
import musicSession from './music-session.json';
import idleNoSpam from './idle-no-spam.json';
import personalityReel from './personality-reel.json';
import privacyStop from './privacy-stop.json';

/** Scripted (mock) scenario fixtures, validated at load. */
export const SCENARIOS: Scenario[] = [firstContact, personalityReel, musicSession, humorSuppression, privacyStop, idleNoSpam].map((s) => parseScenario(s));
