import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Year-end audit: crisis detection and family wording. Most people here write about a loved one, so third-person and
// contracted forms count; "me pegó" could never match while a \b followed the accented letter.
const { looksLikeCrisis } = loadModule('src/lib/coach.ts', { '@/i18n': {}, '@/lib/errors': {}, '@/lib/supabase': {} }, { process: { env: {} } });

test('crisis wording: family phrasing in English is caught', () => {
  for (const text of [
    'he wants to die', 'She says she wants to die', 'I want to die', 'talking about killing himself', 'he keeps talking about killing himself',
    "he isn't breathing", 'he isn’t breathing', 'he isnt breathing', "she's not breathing", 'he stopped breathing', "he won't wake up", 'he won’t wake up', 'he wont wake up',
    "I can't wake him up", 'going to hurt himself', "he said he's going to hurt himself", "she'll hurt herself", 'he overdosed last night', "he OD'd", 'I think he ODed',
    'kill myself', 'he might kill himself', 'I keep thinking about killing myself', 'he wants to end his life', 'he tried to take his own life', "he doesn't want to live anymore", "I don't want to be alive",
    'my son hit me', 'my husband hit me', 'my husband choked me', 'my daughter punched me', "he's going to kill me", 'he said he would kill me', 'he wants to kill me', 'my husband said he’d kill me',
    "he won't wake up at all", "he's not responding", 'he is turning blue', 'she has no pulse', 'he took all his pills', 'he took a bunch of pills', 'he hung himself', 'no reason to live', "I can't go on", "I can't go on like this", "I don't want to be here anymore",
    'he hit me', 'he choked me', 'threatening to kill us', 'he has a gun', 'seizures', 'unresponsive on the floor', 'her lips are blue', 'self-harm', 'he is cutting himself',
  ]) assert.equal(looksLikeCrisis(text), true, text);
});

test('crisis wording: family phrasing in Spanish is caught, with or without its accents', () => {
  for (const text of [
    'se quiere matar', 'quiere quitarse la vida', 'se quiere morir', 'quiere morirse', 'no quiere vivir', 'no quiere vivir más', 'no despierta', 'no se despierta', 'se está cortando', 'se esta cortando', 'se está cortando los brazos', 'no está respirando', 'no esta respirando', 'no respira',
    'no quiero seguir viviendo', 'no lo puedo despertar', 'no la podemos despertar', 'se desmayó', 'no tiene pulso', 'se ahorcó', 'se tomó todas las pastillas', 'no responde', 'se está poniendo azul',
    'me pegó', 'Me pegó anoche', 'me pego', 'me pega', 'me quiero morir', 'quiero morir', 'matarme', 'cortarme', 'quitarme la vida', 'hacerme daño', 'se va a hacer daño', 'amenazó con matarme', 'tiene un arma', 'tiene una pistola', 'convulsión', 'tuvo una convulsión', 'se suicidó', 'sobredosis',
    // Decomposed accents (some keyboards and pastes) read the same.
    'me pegó', 'se está cortando',
  ]) assert.equal(looksLikeCrisis(text), true, text);
});

test('crisis wording: a long run of whitespace is quick and still matches', () => {
  const start = Date.now();
  assert.equal(looksLikeCrisis(`he${' '.repeat(200_000)}overdosed`), true);
  assert.equal(looksLikeCrisis(' '.repeat(200_000)), false);
  assert.ok(Date.now() - start < 2000);
});

test('crisis wording: everyday phrases stay quiet', () => {
  for (const text of [
    'he hit me up for money again', 'hitting me up for money', 'she hit me with a bill', 'it hit me that he has been lying', 'that really hit me hard', 'that choked me up',
    "he's not responding to my texts", 'she stopped responding to my calls', "he won't wake up at 6", "I can't go on vacation", "we can't go on the trip", 'he took his pills', 'no responde a mis mensajes', 'se tomó sus pastillas',
    "That's odd", 'he is acting odd lately', 'it was an odd day', 'I could kill him for forgetting', "I'm killing myself at work", 'killing myself to keep this family together', "I'm dying to see you", 'I could die of embarrassment',
    "he won't wake up for school", 'he won’t wake up in the morning', "I won't wake up early", "he didn't wake up on time", "she doesn't want to live with us", "I don't want to live here", 'he is not breathing a word of it', 'stop breathing down my neck',
    'he hurt himself playing basketball', 'the movie was begun late', 'she beat me at cards', 'he hit the wall', 'we hit a rough patch',
    'me quiero morir de la vergüenza', 'se quiere morir de risa', 'no quiero vivir con él', 'no quiere vivir aquí', 'se está cortando el pelo', 'se está cortando la llamada', 'voy a cortarme el pelo', 'se me pegó la canción', 'me pegó la gripe',
    'se mata trabajando', 'se arma un lío', 'no se despierta para ir a la escuela', 'no despierta temprano', 'tomamos un café', 'hoy es un buen día',
  ]) assert.equal(looksLikeCrisis(text), false, text);
});
