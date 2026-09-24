-- Fix: only join runs of 3+ single characters ("f.u.c.k"), not ordinary one-letter words ("a", "I").
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text := lower(p);
  m text;
begin
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* ][a-z0-9@$!*]){2,})(?:$|[^a-z0-9@$!*.\-_])');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* ]', '', 'g'));
  end loop;
  t := translate(t, '013457@$!', 'oieastasi');
  t := regexp_replace(t, '\*', '', 'g');
  t := regexp_replace(t, '([a-z])\1{2,}', '\1', 'g');
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dick(head)?s?|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '\m(you(''| a)?re|your|ur|you|such an?)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\M'
      or t ~ '\m(i(''| a)?ll|i will|i''m going to|im going to|gonna|going to)\s+(kill|hurt|beat|hit|punch|slap|destroy|end)\s+(you|u|him|her|them)\M'
      or t ~ '\m(kill|hurt) (yourself|urself)\M|\mkys\M|\mwatch your back\M'
      or t ~ '\m(shut up|shut your mouth|nobody (cares|loves you|wants you)|no one (cares|loves you|wants you)|i hate you|go to hell|drop dead|you disgust me|you make me sick)\M';
end $$;
