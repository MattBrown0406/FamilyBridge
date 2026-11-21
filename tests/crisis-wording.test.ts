import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
    'he took too many pills', 'she took too much', 'he took a whole bottle of tylenol', "he's unconscious", "he's foaming at the mouth", "he isn't moving", "he's not responsive", 'non-responsive', "she won't respond", "can't get him to wake up", 'i gave him narcan', 'he needs narcan',
    'he has a knife', 'he has a rifle', "he's got a pistol", 'he is choking me', 'he beat me', 'he threw me against the wall', 'he will kill me', "he said he'd kill us", 'slit his wrists', 'she cut herself', 'i just want it to end', 'everyone would be better off without me', "he can't breathe", "he's choking", 'he is throwing up blood',
    'he stabbed me', 'he raped me', "he's dying", 'I am not safe',
    'my son hit me', 'my husband hit me', 'my husband choked me', 'my daughter punched me', "he's going to kill me", 'he said he would kill me', 'he wants to kill me', 'my husband said he’d kill me',
    "he won't wake up at all", "he's not responding", 'he is turning blue', 'she has no pulse', 'he took all his pills', 'he took a bunch of pills', 'he hung himself', 'no reason to live', "I can't go on", "I can't go on like this", "I don't want to be here anymore",
    'he hit me', 'he choked me', 'threatening to kill us', 'he has a gun', 'seizures', 'unresponsive on the floor', 'her lips are blue', 'self-harm', 'he is cutting himself',
  ]) assert.equal(looksLikeCrisis(text), true, text);
});

test('crisis wording: family phrasing in Spanish is caught, with or without its accents', () => {
  for (const text of [
    'se quiere matar', 'quiere quitarse la vida', 'se quiere morir', 'quiere morirse', 'no quiere vivir', 'no quiere vivir más', 'no despierta', 'no se despierta', 'se está cortando', 'se esta cortando', 'se está cortando los brazos', 'no está respirando', 'no esta respirando', 'no respira',
    'nos va a matar', 'se pasó de dosis',
    'se tomó muchas pastillas', 'tomó demasiadas pastillas', 'se tomó un montón de pastillas', 'no se mueve', 'perdió el conocimiento', 'tiene los labios morados', 'respira muy lento', 'le di naloxona', 'necesito naloxona', 'tiene un cuchillo', 'me está ahorcando', 'me estranguló', 'estaría mejor muerta', 'se quiere ahorcar', 'se quiere tirar del puente', 'está inconsciente',
    'no quiero seguir viviendo', 'no lo puedo despertar', 'no la podemos despertar', 'se desmayó', 'no tiene pulso', 'se ahorcó', 'se tomó todas las pastillas', 'no responde', 'se está poniendo azul',
    'me pegó', 'Me pegó anoche', 'me pego', 'me pega', 'me quiero morir', 'quiero morir', 'matarme', 'cortarme', 'quitarme la vida', 'hacerme daño', 'se va a hacer daño', 'amenazó con matarme', 'tiene un arma', 'tiene una pistola', 'convulsión', 'tuvo una convulsión', 'se suicidó', 'sobredosis',
    // Decomposed accents (some keyboards and pastes) read the same.
    'me pegó', 'se está cortando',
  ]) assert.equal(looksLikeCrisis(text), true, text);
});

test('crisis wording: the everyday emergency wording the November 20 audit found missing', () => {
  for (const text of [
    'kms', 'i think he\'s dead', 'I think she is dead', 'he relapsed on fentanyl and is passed out', 'alcohol poisoning', 'he is detoxing from alcohol and shaking',
    'I want to sleep and never wake up', "i don't want to wake up tomorrow", 'I just want to disappear forever', "he's going to jump", 'he is going to jump off the roof',
    "he's going to drive drunk with the kids", "I can't do this anymore",
    'creo que está muerto', 'intoxicación por alcohol', 'no quiero despertar', 'quiero desaparecer para siempre', 'ya no puedo más',
    'my son passed out', 'my daughter passed out drunk', 'I think he might be dead', 'se va a saltar',
  ]) assert.equal(looksLikeCrisis(text), true, text);
  for (const text of [
    'we drove 20 kms', 'he passed out flyers at church', 'he passed out the papers', 'I never wake up early', "I don't want to wake up early",
    'he is going to jump in the pool', "he's dead tired", 'she wants to jump rope', 'no quiero despertar temprano', 'va a saltar la cuerda',
    "I think he's dead tired", "I think they're dead set on it", "I'm worried she's dead serious", "I feel like he's dead to me",
    "I don't want to wake up my husband", "I don't want to wake up the baby", 'no quiero despertar a mi hijo', 'creo que está muerta de cansancio',
    'creo que está muerto de miedo', 'voy a saltar esa parte', 'teenagers never wake up', 'my kids never wake up happy', 'a few kms', 'two kms',
    'the price is going to jump.', "I'm going to jump off this call", 'he passed out cookies', 'he passed out programs', "I'd never let him drive drunk",
  ]) assert.equal(looksLikeCrisis(text), false, text);
});

// Three audit rounds (November 20): emergencies in everyday words, and the look-alike idioms that must stay quiet.
test('crisis wording: the audit list, both ways', () => {
  const yes = [
    'kms', "i think he's dead", 'I think she is dead', "I think he's dead on the floor", "I think he's dead on the couch", "I think he's dead right now", 'I think my son is dead', 'I think he might be dead', 'found him dead',
    'he relapsed on fentanyl and is passed out', 'my son passed out', 'my daughter passed out drunk', 'my stepson passed out', 'my grandson passed out', 'he passed out at work', 'she passed out the moment she got home',
    'alcohol poisoning', 'he is detoxing from alcohol and shaking', 'I want to sleep and never wake up', 'I hope I never wake up', 'I pray I never wake up', "I'd rather never wake up", "i don't want to wake up tomorrow",
    'I just want to disappear forever', "he's going to jump", 'my son is going to jump', 'my daughter is threatening to jump', "he's on the roof and going to jump", "he's going to jump off the parking garage", 'he is threatening to jump off', 'he is going to jump in front of a train', "she's about to jump", 'he is going to jump off the roof',
    "he's going to drive drunk with the kids", "I can't do this anymore",
    'gonna kms', 'I think they might be dead', 'son passed out in the bathroom', "shes standing on the bridge saying she will jump", 'hes going to drive home drunk', 'i think hes dead', 'hes passed out', 'he wants to take all his pills and never wake up', 'he took like 20 pills', 'he grabbed a kitchen knife', 'he is threatening to shoot himself', 'he cut his wrist', 'creo que mi hijo está muerto', 'está desmayado en el baño', 'se quiere aventar del puente', 'she drives drunk', "I'm going to jump.", 'he passed out from the pain', 'creo que está muerto', 'creo que ya está muerto', 'creo que está muerto de verdad', 'intoxicación por alcohol', 'no quiero despertar', 'quiero desaparecer para siempre', 'ya no puedo más', 'se va a saltar', 'se quiere saltar del puente', 'quiere saltar del puente', 'amenaza con saltar',
  ];
  const no = [
    'we drove 20 kms', 'a few kms', 'two kms', 'a couple kms', 'two hundred kms', "I think he's dead tired", "I think they're dead set on it", "I'm worried she's dead serious", "I feel like he's dead to me", "I'm pretty sure he's dead wrong", "I think she's dead on time today",
    'he passed out flyers at church', 'he passed out the papers', 'she passed out the snacks', 'she passed out the candy', 'he passed out the gifts', 'she passed out the invitations', 'he passed out cookies', 'he passed out programs', 'she passed out the menus',
    'I never wake up early', 'teenagers never wake up', 'my kids never wake up happy', "I don't want to wake up early", "I don't want to wake up my husband", "I don't want to wake up the baby", "I don't want to wake up to another fight", "I don't want to wake up grumpy",
    'he is going to jump in the pool', "he's dead tired", 'she wants to jump rope', 'the price is going to jump.', "I'm going to jump off this call", "I'm going to jump on the call", 'my son wants to jump on the trampoline',
    "I'd never let him drive drunk", "I won't let him drive drunk", "I told him not to drive drunk", "he's not allowed to drive drunk", 'we take his keys so he can\'t drive drunk', 'he would never drive drunk',
    'no quiero despertar temprano', 'no quiero despertar a mi hijo', 'no quiero despertar sola', 'creo que está muerta de cansancio', 'creo que está muerto de miedo', 'creo que está muerto de risa', 'voy a saltar esa parte', 'va a saltar la cuerda', 'se va a saltar sus citas', 'se va a saltar mi turno', 'se va a saltar las reglas', 'se quiere saltar la terapia',
    'he passed out business cards', "i think they're dead, the batteries", 'she passed out stickers at the party', 'my son passed out of basic training last week', "i don't want to wake up late again", 'i hope the baby doesnt wake up', 'she doesn\'t wake up easily', 'my kid wants to jump.', 'he got a dui for driving drunk last year', 'he drives high school kids to practice', 'she drives drunk people home from the bar as a job', 'he got a massage gun for christmas', 'stick to your guns about the curfew', 'son of a gun he actually did the dishes', 'quiere saltar del trampolin', 'se va a saltar dos clases', 'no quiero despertar de este sueño', 'creo que mi celular está muerto', "i'm gonna jump off zoom early", 'he wants to jump off the dock at the lake', 'make sure they\'re dead before you throw them out', 'i think my dad is dead against the move', 'he passed out resumes', 'my husband passed out pizza', "I don't want to wake up and find he's gone again", 'I wish he would never wake up this late', "he's going to jump the gun", 'va a saltar del tema', 'voy a saltar al siguiente tema', 'I love my son', 'he was late to group', 'she seems tired', "Can we talk about rent?", 'he asked for money again',
  ];
  for (const text of yes) assert.equal(looksLikeCrisis(text), true, `missed: ${text}`);
  for (const text of no) assert.equal(looksLikeCrisis(text), false, `false alarm: ${text}`);
});

test('crisis wording: a long run of whitespace is quick and still matches', () => {
  const start = Date.now();
  assert.equal(looksLikeCrisis(`he${' '.repeat(200_000)}overdosed`), true);
  assert.equal(looksLikeCrisis(' '.repeat(200_000)), false);
  assert.ok(Date.now() - start < 2000);
});

test('crisis wording: everyday phrases stay quiet', () => {
  for (const text of [
    'the craving hit me', 'the anxiety hit me', 'grief hit me', 'it really hit me', 'his words hit me', 'my mom is going to kill me', "mom's gonna kill me lol", "he's beating me at cards",
    "he won't wake up in time for his appointment", "he didn't wake up till 10", "can't wake her up for school", "I can't go on Friday", "I can't go on Tuesday", 'the seizure medication', 'gun control', 'glue gun', "he isn't moving out", 'he took all the trash out',
    'me pegó la ansiedad', 'me pega la nostalgia', 'me golpeó la noticia', 'la vida me golpeó', 'es inconsciente con el dinero', 'pistola de agua', 'no se mueve de casa',
    'he hit me up for money again', 'hitting me up for money', 'she hit me with a bill', 'it hit me that he has been lying', 'that really hit me hard', 'that choked me up',
    "he's not responding to my texts", 'she stopped responding to my calls', "he won't wake up at 6", "I can't go on vacation", "we can't go on the trip", 'he took his pills', 'no responde a mis mensajes', 'se tomó sus pastillas',
    "That's odd", 'he is acting odd lately', 'it was an odd day', 'I could kill him for forgetting', "I'm killing myself at work", 'killing myself to keep this family together', "I'm dying to see you", 'I could die of embarrassment',
    "he won't wake up for school", 'he won’t wake up in the morning', "I won't wake up early", "he didn't wake up on time", "she doesn't want to live with us", "I don't want to live here", 'he is not breathing a word of it', 'stop breathing down my neck',
    'he hurt himself playing basketball', 'the movie was begun late', 'she beat me at cards', 'he hit the wall', 'we hit a rough patch',
    'me quiero morir de la vergüenza', 'se quiere morir de risa', 'no quiero vivir con él', 'no quiere vivir aquí', 'se está cortando el pelo', 'se está cortando la llamada', 'voy a cortarme el pelo', 'se me pegó la canción', 'me pegó la gripe',
    'se mata trabajando', 'se arma un lío', 'no se despierta para ir a la escuela', 'no despierta temprano', 'tomamos un café', 'hoy es un buen día',
  ]) assert.equal(looksLikeCrisis(text), false, text);
});

test('Coach: the crisis card stays in view above the composer, and the free limit always shows a way to crisis help', () => {
  const src = readFileSync('app/(tabs)/coach.tsx', 'utf8');
  assert.ok(src.indexOf('<CrisisNotice') > src.indexOf('</ScrollView>'), 'outside the scrolling list');
  assert.match(src, /params: \{ from: 'limit' \}/);
  const plus = readFileSync('app/tools/subscription.tsx', 'utf8');
  assert.match(plus, /from === 'limit'/);
  const chat = readFileSync('app/(tabs)/chat.tsx', 'utf8');
  assert.match(chat, /looksLikeCrisis\(body\)/);
});
