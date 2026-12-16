// Hand-written pronunciation lexicon (ARPAbet with stress digits, CMUdict conventions).
// It covers the words letter-to-sound rules are worst at: function words, irregular
// spellings and the vocabulary used by the number normaliser. Everything else goes
// through the rule system in lts.js. test/lexicon.test.js cross-checks every entry
// against CMUdict when it is available, so a typo here cannot hide.

const RAW = `
a AH0
about AH0 B AW1 T
above AH0 B AH1 V
after AE1 F T ER0
again AH0 G EH1 N
against AH0 G EH1 N S T
ago AH0 G OW1
all AO1 L
almost AO1 L M OW2 S T
along AH0 L AO1 NG
already AO0 L R EH1 D IY0
also AO1 L S OW0
although AO2 L DH OW1
always AO1 L W EY2 Z
am AE1 M
among AH0 M AH1 NG
an AE1 N
and AH0 N D
another AH0 N AH1 DH ER0
any EH1 N IY0
anyone EH1 N IY0 W AH2 N
anything EH1 N IY0 TH IH2 NG
are AA1 R
around ER0 AW1 N D
as AE1 Z
ask AE1 S K
at AE1 T
away AH0 W EY1
be B IY1
because B IH0 K AH1 Z
been B IH1 N
before B IH0 F AO1 R
being B IY1 IH0 NG
below B IH0 L OW1
between B IH0 T W IY1 N
both B OW1 TH
bread B R EH1 D
break B R EY1 K
brother B R AH1 DH ER0
build B IH1 L D
built B IH1 L T
busy B IH1 Z IY0
but B AH1 T
buy B AY1
by B AY1
can K AE1 N
cannot K AE1 N AA0 T
city S IH1 T IY0
come K AH1 M
computer K AH0 M P Y UW1 T ER0
could K UH1 D
country K AH1 N T R IY0
daughter D AO1 T ER0
day D EY1
did D IH1 D
do D UW1
does D AH1 Z
done D AH1 N
door D AO1 R
down D AW1 N
during D UH1 R IH0 NG
each IY1 CH
early ER1 L IY0
earth ER1 TH
either IY1 DH ER0
enough IH0 N AH1 F
even IY1 V IH0 N
ever EH1 V ER0
every EH1 V ER0 IY0
eye AY1
eyes AY1 Z
family F AE1 M AH0 L IY0
father F AA1 DH ER0
few F Y UW1
find F AY1 N D
for F AO1 R
four F AO1 R
friend F R EH1 N D
friends F R EH1 N D Z
from F R AH1 M
front F R AH1 N T
give G IH1 V
glottis G L AA1 T IH0 S
go G OW1
goes G OW1 Z
gone G AO1 N
good G UH1 D
great G R EY1 T
group G R UW1 P
had HH AE1 D
has HH AE1 Z
have HH AE1 V
he HH IY1
heart HH AA1 R T
hello HH AH0 L OW1
her HH ER1
here HH IY1 R
him HH IH1 M
his HH IH1 Z
home HH OW1 M
house HH AW1 S
how HH AW1
however HH AW2 EH1 V ER0
i AY1
idea AY0 D IY1 AH0
if IH1 F
in IH1 N
into IH1 N T UW0
is IH1 Z
island AY1 L AH0 N D
it IH1 T
its IH1 T S
just JH AH1 S T
know N OW1
knowledge N AA1 L IH0 JH
language L AE1 NG G W AH0 JH
laugh L AE1 F
learn L ER1 N
leave L IY1 V
listen L IH1 S AH0 N
live L IH1 V
love L AH1 V
machine M AH0 SH IY1 N
many M EH1 N IY0
me M IY1
measure M EH1 ZH ER0
might M AY1 T
minute M IH1 N AH0 T
money M AH1 N IY0
month M AH1 N TH
more M AO1 R
most M OW1 S T
mother M AH1 DH ER0
move M UW1 V
much M AH1 CH
music M Y UW1 Z IH0 K
must M AH1 S T
my M AY1
never N EH1 V ER0
new N UW1
no N OW1
none N AH1 N
nowhere N OW1 W EH2 R
not N AA1 T
nothing N AH1 TH IH0 NG
now N AW1
of AH1 V
off AO1 F
often AO1 F AH0 N
ok OW2 K EY1
okay OW2 K EY1
old OW1 L D
on AA1 N
once W AH1 N S
one W AH1 N
only OW1 N L IY0
or AO1 R
other AH1 DH ER0
our AW1 ER0
out AW1 T
over OW1 V ER0
own OW1 N
people P IY1 P AH0 L
person P ER1 S AH0 N
picture P IH1 K CH ER0
place P L EY1 S
please P L IY1 Z
pretty P R IH1 T IY0
put P UH1 T
question K W EH1 S CH AH0 N
quick K W IH1 K
quiet K W AY1 AH0 T
rather R AE1 DH ER0
read R IY1 D
really R IH1 L IY0
right R AY1 T
said S EH1 D
says S EH1 Z
school S K UW1 L
see S IY1
seven S EH1 V AH0 N
shall SH AE1 L
she SH IY1
should SH UH1 D
show SH OW1
sign S AY1 N
since S IH1 N S
small S M AO1 L
so S OW1
some S AH1 M
someone S AH1 M W AH2 N
something S AH1 M TH IH0 NG
sometimes S AH1 M T AY2 M Z
son S AH1 N
sound S AW1 N D
speak S P IY1 K
speech S P IY1 CH
station S T EY1 SH AH0 N
still S T IH1 L
study S T AH1 D IY0
such S AH1 CH
sure SH UH1 R
synthesis S IH1 N TH AH0 S IH0 S
synthesizer S IH1 N TH AH0 S AY2 Z ER0
synthesiser S IH1 N TH AH0 S AY2 Z ER0
talk T AO1 K
than DH AE1 N
thank TH AE1 NG K
thanks TH AE1 NG K S
that DH AE1 T
the DH AH0
their DH EH1 R
them DH EH1 M
then DH EH1 N
there DH EH1 R
these DH IY1 Z
they DH EY1
thing TH IH1 NG
things TH IH1 NG Z
think TH IH1 NG K
this DH IH1 S
those DH OW1 Z
though DH OW1
thought TH AO1 T
through TH R UW1
time T AY1 M
to T UW1
today T AH0 D EY1
together T AH0 G EH1 DH ER0
tomorrow T AH0 M AA1 R OW2
tonight T AH0 N AY1 T
too T UW1
touch T AH1 CH
toward T AH0 W AO1 R D
two T UW1
under AH1 N D ER0
understand AH2 N D ER0 S T AE1 N D
understood AH2 N D ER0 S T UH1 D
until AH0 N T IH1 L
up AH1 P
upon AH0 P AA1 N
us AH1 S
use Y UW1 S
used Y UW1 Z D
usually Y UW1 ZH AH0 W AH0 L IY0
very V EH1 R IY0
voice V OY1 S
walk W AO1 K
want W AA1 N T
was W AA1 Z
water W AO1 T ER0
way W EY1
we W IY1
weather W EH1 DH ER0
were W ER1
what W AH1 T
when W EH1 N
where W EH1 R
whether W EH1 DH ER0
which W IH1 CH
while W AY1 L
who HH UW1
whole HH OW1 L
whom HH UW1 M
whose HH UW1 Z
why W AY1
will W IH1 L
with W IH1 DH
woman W UH1 M AH0 N
women W IH1 M AH0 N
word W ER1 D
words W ER1 D Z
work W ER1 K
world W ER1 L D
would W UH1 D
write R AY1 T
year Y IH1 R
years Y IH1 R Z
yes Y EH1 S
yesterday Y EH1 S T ER0 D EY2
yet Y EH1 T
you Y UW1
young Y AH1 NG
your Y AO1 R
# ---- numbers / normaliser vocabulary ----
zero Z IH1 R OW0
oh OW1
three TH R IY1
five F AY1 V
six S IH1 K S
eight EY1 T
nine N AY1 N
ten T EH1 N
eleven IH0 L EH1 V AH0 N
twelve T W EH1 L V
thirteen TH ER1 T IY1 N
fourteen F AO1 R T IY1 N
fifteen F IH0 F T IY1 N
sixteen S IH0 K S T IY1 N
seventeen S EH1 V AH0 N T IY1 N
eighteen EY0 T IY1 N
nineteen N AY1 N T IY1 N
twenty T W EH1 N T IY0
thirty TH ER1 D IY0
forty F AO1 R T IY0
fifty F IH1 F T IY0
sixty S IH1 K S T IY0
seventy S EH1 V AH0 N T IY0
eighty EY1 T IY0
ninety N AY1 N T IY0
hundred HH AH1 N D R AH0 D
thousand TH AW1 Z AH0 N D
million M IH1 L Y AH0 N
billion B IH1 L Y AH0 N
trillion T R IH1 L Y AH0 N
quadrillion K W AA0 D R IH1 L Y AH0 N
first F ER1 S T
second S EH1 K AH0 N D
third TH ER1 D
fifth F IH1 F TH
eighth EY1 T TH
ninth N AY1 N TH
twelfth T W EH1 L F TH
twentieth T W EH1 N T IY0 IH0 TH
thirtieth TH ER1 T IY0 IH0 TH
fortieth F AO1 R T IY0 IH0 TH
fiftieth F IH1 F T IY0 IH0 TH
sixtieth S IH1 K S T IY0 IH0 TH
seventieth S EH1 V AH0 N T IY0 IH0 TH
eightieth EY1 T IY0 IH0 TH
ninetieth N AY1 N T IY0 IH0 TH
hundredth HH AH1 N D R AH0 D TH
thousandth TH AW1 Z AH0 N D TH
millionth M IH1 L Y AH0 N TH
half HH AE1 F
halves HH AE1 V Z
quarter K W AO1 R T ER0
quarters K W AO1 R T ER0 Z
point P OY1 N T
minus M AY1 N AH0 S
plus P L AH1 S
percent P ER0 S EH1 N T
dollar D AA1 L ER0
dollars D AA1 L ER0 Z
cent S EH1 N T
cents S EH1 N T S
pound P AW1 N D
pounds P AW1 N D Z
euro Y UH1 R OW0
euros Y UH1 R OW0 Z
pence P EH1 N S
o'clock AH0 K L AA1 K
equals IY1 K W AH0 L Z
times T AY1 M Z
over OW1 V ER0
dot D AA1 T
slash S L AE1 SH
number N AH1 M B ER0
degrees D IH0 G R IY1 Z
doctor D AA1 K T ER0
mister M IH1 S T ER0
missus M IH1 S IH0 Z
saint S EY1 N T
street S T R IY1 T
avenue AE1 V AH0 N UW2
versus V ER1 S AH0 S
et EH1 T
cetera S EH1 T ER0 AH0
example IH0 G Z AE1 M P AH0 L
mount M AW1 N T
professor P R AH0 F EH1 S ER0
junior JH UW1 N Y ER0
senior S IY1 N Y ER0
january JH AE1 N Y UW0 EH2 R IY0
february F EH1 B Y AH0 W EH2 R IY0
march M AA1 R CH
april EY1 P R AH0 L
may M EY1
june JH UW1 N
july JH UW0 L AY1
august AA1 G AH0 S T
september S EH0 P T EH1 M B ER0
october AA0 K T OW1 B ER0
november N OW0 V EH1 M B ER0
december D IH0 S EH1 M B ER0
monday M AH1 N D EY2
tuesday T UW1 Z D EY2
wednesday W EH1 N Z D EY2
thursday TH ER1 Z D EY2
friday F R AY1 D EY2
saturday S AE1 T ER0 D EY2
sunday S AH1 N D EY2
# ---- irregular common words ----
answer AE1 N S ER0
beautiful B Y UW1 T AH0 F AH0 L
bicycle B AY1 S IH0 K AH0 L
blood B L AH1 D
board B AO1 R D
bought B AO1 T
broad B R AO1 D
business B IH1 Z N AH0 S
calm K AA1 M
castle K AE1 S AH0 L
chaos K EY1 AA2 S
character K EH1 R IH0 K T ER0
choir K W AY1 ER0
colonel K ER1 N AH0 L
colour K AH1 L ER0
color K AH1 L ER0
cough K AO1 F
debt D EH1 T
dough D OW1
egg EH1 G
engine EH1 N JH AH0 N
english IH1 NG G L IH0 SH
evening IY1 V N IH0 NG
flood F L AH1 D
foreign F AO1 R AH0 N
four F AO1 R
genre ZH AA1 N R AH0
guess G EH1 S
guide G AY1 D
heard HH ER1 D
height HH AY1 T
honest AA1 N AH0 S T
honour AA1 N ER0
honor AA1 N ER0
hour AW1 ER0
hours AW1 ER0 Z
iron AY1 ER0 N
juice JH UW1 S
key K IY1
kind K AY1 N D
knife N AY1 F
knight N AY1 T
lamb L AE1 M
lead L IY1 D
light L AY1 T
listen L IH1 S AH0 N
loose L UW1 S
lose L UW1 Z
lost L AO1 S T
meant M EH1 N T
mind M AY1 N D
moon M UW1 N
night N AY1 T
ocean OW1 SH AH0 N
once W AH1 N S
pizza P IY1 T S AH0
police P AH0 L IY1 S
receipt R IH0 S IY1 T
rhythm R IH1 DH AH0 M
science S AY1 AH0 N S
shoe SH UW1
sugar SH UH1 G ER0
sword S AO1 R D
tongue T AH1 NG
truth T R UW1 TH
view V Y UW1
was W AA1 Z
wednesday W EH1 N Z D EY2
wolf W UH1 L F
won W AH1 N
yacht Y AA1 T
`;

// letter names, used when spelling initialisms ("FBI" → EH1 F B IY1 AY1)
export const LETTER_NAMES = {
  a: 'EY1', b: 'B IY1', c: 'S IY1', d: 'D IY1', e: 'IY1', f: 'EH1 F', g: 'JH IY1', h: 'EY1 CH',
  i: 'AY1', j: 'JH EY1', k: 'K EY1', l: 'EH1 L', m: 'EH1 M', n: 'EH1 N', o: 'OW1', p: 'P IY1',
  q: 'K Y UW1', r: 'AA1 R', s: 'EH1 S', t: 'T IY1', u: 'Y UW1', v: 'V IY1',
  w: 'D AH1 B AH0 L Y UW0', x: 'EH1 K S', y: 'W AY1', z: 'Z IY1',
};

export const LEXICON = new Map();
for (const line of RAW.split('\n')) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const [w, ...ph] = t.split(/\s+/);
  if (!LEXICON.has(w)) LEXICON.set(w, ph.join(' '));
}

// Function words never receive a pitch accent and are destressed in running speech.
export const FUNCTION_WORDS = new Set(`a an the and or but nor so yet if of to in on at by for from with as into onto upon
about over under than then that this these those there here is am are was were be been being
do does did have has had will would shall should can could may might must not
i me my mine you your yours he him his she her hers it its we us our they them their
who whom whose which what when where why how
up out off down`.split(/\s+/));

// Weak forms: a function word in running speech has its vowel reduced to schwa.
export const WEAK_FORMS = {
  and: 'AH0 N D', or: 'ER0', but: 'B AH0 T', of: 'AH0 V', to: 'T AH0', for: 'F ER0', from: 'F R AH0 M',
  at: 'AH0 T', as: 'AH0 Z', than: 'DH AH0 N', that: 'DH AH0 T', can: 'K AH0 N', are: 'ER0',
  was: 'W AH0 Z', were: 'W ER0', have: 'HH AH0 V', has: 'HH AH0 Z', had: 'HH AH0 D', do: 'D UW0',
  does: 'D AH0 Z', you: 'Y UW0', your: 'Y ER0', them: 'DH AH0 M', his: 'HH IH0 Z', her: 'HH ER0',
  an: 'AH0 N', some: 'S AH0 M', the: 'DH AH0', a: 'AH0', is: 'IH0 Z', it: 'IH0 T', in: 'IH0 N',
  on: 'AA0 N', with: 'W IH0 DH', be: 'B IY0', been: 'B IH0 N', he: 'HH IY0', we: 'W IY0', me: 'M IY0',
  she: 'SH IY0', they: 'DH EY0', my: 'M AY0', by: 'B AY0', i: 'AY0', will: 'W IH0 L', would: 'W UH0 D',
  could: 'K UH0 D', should: 'SH UH0 D', not: 'N AA0 T', if: 'IH0 F', so: 'S OW0', this: 'DH IH0 S',
  there: 'DH ER0', their: 'DH ER0', our: 'AW0 ER0', us: 'AH0 S', him: 'HH IH0 M', who: 'HH UW0',
};
