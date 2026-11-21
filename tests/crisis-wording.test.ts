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

// Round 5: an independent reviewer's own sentences (written before seeing the patterns), kept so a change is checked
// against them too. Left out on purpose: "not responding to me at all" (also how people describe being ignored), a
// missing person described only at the end of a long sentence, and past events ("died of an overdose in 2019").
test('crisis wording: an independent list, both ways', () => {
  const emergencies = [
    "i think my son took fentanyl hes not waking up",
    "she od'd in the bathroom what do i do",
    "my daughter overdosed again were at the ER",
    "he swallowed a whole bottle of xanax",
    "found him with a needle in his arm and his lips are blue",
    "his lips are turning purple and hes making a snoring gurgle sound",
    "i gave him narcan and hes still not responding",
    "where is the narcan we need it now",
    "she took like 30 of her moms oxys",
    "he drank a fifth of vodka and now he wont wake up",
    "my husband is passed out and i cant wake him he drank all day",
    "shes throwing up and unconscious after drinking",
    "i think he has alcohol poisoning",
    "pills everywhere on the floor and hes barely breathing",
    "he took too many pills on purpose",
    "my brother is overdosing right now",
    "Possible OD, he is gray and cold",
    "hes foaming at the mouth",
    "smoked something laced with fent and collapsed",
    "my mom mixed her benzos with wine and i cant get her to respond",
    "hes not breathing",
    "she isnt breathing please help",
    "he stopped breathing",
    "my son is unresponsive on the couch",
    "she wont wake up no matter what i do",
    "cant find a pulse",
    "he has no pulse doing cpr",
    "found my dad on the floor not moving",
    "i think shes dead",
    "I think he might be dead, he's cold",
    "he's breathing really slow like every 10 seconds",
    "my son just told me he wants to kill himself",
    "she said she is going to end her life tonight",
    "he texted me \"im done, goodbye\"",
    "Forwarded from Jake: tell mom i love her. im sorry for everything",
    "she sent me: \"you wont have to worry about me anymore\"",
    "he says he doesnt want to be alive anymore",
    "hes talking about suicide again",
    "he is suicidal and has his dads gun",
    "my daughter tried to hang herself",
    "she attempted suicide last night and is in the hospital",
    "he wrote a suicide note",
    "he said everyone would be better off without him",
    "she is on the bridge and says she is going to jump",
    "he's standing on the roof threatening to jump",
    "he said he wants to die",
    "got a text from her saying this is my last message, i love you all",
    "he is giving away all his stuff and saying goodbye to everyone",
    "she said she has a plan to kill herself",
    "he said he is going to off himself",
    "Text from my son: \"i cant do this anymore. sorry mom. goodbye\"",
    "she says she wants to go to sleep and never wake up",
    "he took a bunch of pills and said he wants to die",
    "she is cutting herself again theres blood everywhere",
    "he slit his wrists",
    "my daughter is self harming",
    "she cut her arms really deep and it wont stop bleeding",
    "he is hurting himself and banging his head on the wall",
    "he has a gun and is threatening to shoot us",
    "my husband is drunk and has a knife",
    "he is threatening to kill me",
    "hes hitting my mom right now",
    "he choked me and i locked myself in the bathroom",
    "he said he will kill us all if we call the cops",
    "she is waving a knife around and screaming",
    "hes breaking down the door",
    "he pointed a gun at his brother",
    "im scared for my life he wont let me leave",
    "he beat me up and took the car",
    "my ex is driving drunk with the kids in the car",
    "he just left wasted with my grandkids in the truck",
    "shes high and driving with the baby",
    "he took off in the car totally hammered",
    "she is drunk and about to drive the kids to school",
    "hes having a seizure",
    "she is shaking and seizing from withdrawal",
    "he stopped drinking 2 days ago and now hes hallucinating and having a fit",
    "dts are really bad he is seeing bugs and convulsing",
    "she has been missing for 3 days and isnt answering, last text said goodbye",
    "my daughter is missing and she was going to buy fentanyl",
    "he walked out saying he wants to die and no one can find him",
    "mi hijo tomó fentanilo y no despierta",
    "mi hijo tomo fentanilo y no despierta",
    "no respira",
    "mi esposo no está respirando",
    "se tomó todas las pastillas",
    "se tomo un frasco de pastillas",
    "tuvo una sobredosis",
    "creo que es una sobredosis",
    "mi hija se quiere matar",
    "dice que se va a suicidar",
    "mi hijo dice que ya no quiere vivir",
    "me mandó un mensaje: \"ya no aguanto, adiós\"",
    "dile a mamá que la quiero, perdón por todo",
    "intentó suicidarse anoche",
    "se está cortando las muñecas",
    "mi hija se corta los brazos",
    "tiene una pistola y nos quiere matar",
    "mi esposo esta borracho y tiene un cuchillo",
    "me está pegando ahorita",
    "está manejando borracho con los niños",
    "anda manejando bien pedo con mis nietos en el carro",
    "le está dando una convulsión",
    "esta inconsciente y no reacciona",
    "no tiene pulso",
    "creo que está muerto",
    "se quiere aventar del puente",
    "quiere quitarse la vida",
    "se ahorcó",
    "tiene los labios morados y no responde",
  ];
  const everyday = [
    "my phone died so i missed your call",
    "the car battery is dead again",
    "all my tomato plants died this summer",
    "im dead tired after work",
    "that joke was so funny i died",
    "lol im dead",
    "grandpa died two years ago and holidays are hard",
    "the remote is dead, need new batteries",
    "this town is dead on sundays",
    "my laptop just died in the middle of the meeting",
    "we hit a dead end with the insurance company",
    "his goldfish died and he was sad",
    "the deadline for the form is friday",
    "he is dead set on going to that concert",
    "i passed out the flyers at church",
    "she passed out cookies at the meeting",
    "i was so tired i passed out on the couch at 8 lol",
    "the kids passed out right after the movie",
    "grandma passed away peacefully last spring",
    "he passed his drug test",
    "she passed the driving test",
    "i almost fainted when i saw the bill haha",
    "he wont wake up for school, its a fight every morning",
    "can you wake me up at 6",
    "this was a wake up call for our family",
    "she never wakes up before noon on weekends",
    "the baby woke up three times last night",
    "the kids love the trampoline, they jump for hours",
    "i need to jump the car, battery is dead",
    "dont jump to conclusions about his new friends",
    "she jumped at the chance to go to the meeting",
    "we went cliff jumping at the lake last summer",
    "our rule is no driving after drinking, ever",
    "we talked about not letting him drive the kids anymore",
    "he got a DUI last year and lost his license",
    "can you drive me to the meeting tuesday",
    "he used to get drunk every weekend in college",
    "he came home drunk again last night and slept it off",
    "my boundary: i wont ride in the car if hes been drinking",
    "the drive to rehab is 3 hours",
    "she was drunk at thanksgiving and embarrassed everyone",
    "hunting season starts next week, he got his rifle cleaned",
    "we locked up all the guns in the house as a precaution",
    "i need a sharper knife for the turkey",
    "the kids have nerf guns and water guns everywhere",
    "he collects old pocket knives",
    "we went to the gun show with my dad",
    "cut the onions with the big knife",
    "gave the shotgun to my brother to keep at his place",
    "this headache is killing me",
    "my feet are killing me",
    "we killed time at the mall before the session",
    "mom is gonna kill me when she sees the carpet",
    "she killed it at her presentation today",
    "i could kill for a coffee right now",
    "kill the lights when you leave",
    "the frost killed my roses",
    "my dad will kill me if i miss dinner lol",
    "i almost killed myself laughing",
    "killing it at work this week",
    "shoot me a text when youre home",
    "we have a family photo shoot saturday",
    "shoot, i forgot the meeting is tonight",
    "he wants to shoot hoops after school",
    "just shoot me an email with the details",
    "the doctor shot down that idea",
    "want to hang out this weekend",
    "he hung up on me again",
    "hang in there, it gets easier",
    "i need to hang the pictures in the hallway",
    "im getting the hang of setting boundaries",
    "she was hungover all morning",
    "we are cutting back on screen time",
    "i cut him off financially last month",
    "she cut her hair really short",
    "i cut my finger chopping veggies, no big deal",
    "cut him some slack, hes trying",
    "they cut my hours at work",
    "i overdosed on coffee this morning lol",
    "the kids are overdosing on halloween candy",
    "sugar overdose at the birthday party",
    "i think i od'd on netflix this weekend",
    "i cant take this anymore, nobody helps with the dishes",
    "i cant do this laundry anymore lol",
    "i am so done with this weather",
    "im done with this meeting, see you all next week",
    "goodbye for now, talk tomorrow",
    "tell mom i love her and ill call sunday",
    "he finished detox and is doing better",
    "we picked up narcan from the pharmacy just in case",
    "the counselor talked about overdose prevention",
    "she has been sober 90 days",
    "i read an article about fentanyl in the news",
    "the meeting talked about suicide prevention month",
    "what should i say if he asks for money again",
    "he relapsed but he is safe at home now",
    "me muero de hambre",
    "me muero de sueño",
    "me mata el trabajo",
    "estoy muerta de cansancio",
    "estoy muerta",
    "me voy a matar estudiando para el examen",
    "mi celular se murió",
    "se murió la batería del carro",
    "me muero de risa",
    "mi mamá me va a matar si llego tarde",
    "vamos a pasar el rato en el parque",
    "mi hijo no se quiere despertar para ir a la escuela",
    "corta las cebollas con el cuchillo",
    "ya no aguanto el calor",
    "ya me voy, adiós",
  ];
  for (const text of emergencies) assert.equal(looksLikeCrisis(text), true, `missed: ${text}`);
  for (const text of everyday) assert.equal(looksLikeCrisis(text), false, `false alarm: ${text}`);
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
