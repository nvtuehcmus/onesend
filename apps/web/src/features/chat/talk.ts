import type { Locale } from "../../lib/i18n";
import type { ActName } from "./acts";

/*
 * What the dog says: Cún Nâu, "brown puppy", its name in every language. The
 * text of the page is in lib/i18n.ts; this is not that but a character talking,
 * in the voice the chat answers in: in Vietnamese the homely one of the south,
 * where it is "tui". The visitor is "ní", which one calls somebody one is
 * talking with: so only after the chat, and till then they are "có ai", "khách"
 * or nothing at all.
 */

/** What it says in one go: a message, or two in a row, the second at the trick's turn. */
export type Say = readonly [string, string?];

/** The tricks it does of its own accord, one after another. The others have their occasions. */
export const BITS = [
  "hop",
  "wave",
  "cheer",
  "spin",
  "peek",
  "fetch",
  "bark",
  "lick",
  "shake",
  "tilt",
  "drum",
  "beg",
  "shy",
  "zoom",
  "dance",
  "sneeze",
  "sniff",
  "wink",
] as const satisfies readonly ActName[];

/** The other occasions: it arrives, falls asleep, is woken, or the visitor does something. The chat open, the chat speaks. */
type Moment = "arrive" | "yawn" | "start" | "pet" | "drop" | "open" | "close" | "back";

export type Topic = (typeof BITS)[number] | Moment;

const vi: Record<Topic, readonly Say[]> = {
  arrive: [
    ["Ủa, có ai tới kìa!", "Lô lô lô, Cún Nâu nè!"],
    ["Có khách! Có khách!", "Cún Nâu mừng muốn rớt cái đuôi luôn á!"],
    ["Ai dzậy ta? Vô đi, vô đi!", "Cún Nâu ngóng khách từ sáng tới giờ á"],
  ],
  hop: [
    ["Có người tới! Có người tới kìa!"],
    ["Mừng quá, nhảy luôn nè!"],
    ["Nhún nhún nhún, có khách là vui"],
  ],
  wave: [
    ["Hế lô hế lô, đập tay miếng coi!"],
    ["Ê ê, tui nè, tui nè!"],
    ["Vẫy vẫy vẫy, thấy tui chưa?"],
  ],
  cheer: [
    ["Hoan hô! Bữa nay vui quá xá!"],
    ["Bà con ơi, nhà có khách xịn nè!"],
    ["Ai dễ thương nhất trang này? Tui chứ ai!"],
  ],
  spin: [
    ["Mừng quá xoay mấy vòng ăn mừng", "Ui… chóng mặt quá trời"],
    ["Coi tui múa nè", "Trời đất quay cuồng…"],
  ],
  peek: [
    ["Ủa tui đâu rồi ta?", "Ú oàaa! Tui nè!"],
    ["Đố ai kiếm được tui", "Hù! Hết hồn chưa?"],
  ],
  fetch: [
    ["Để tui lục coi có gì hay hông", "Có thư nè! Có thư nè!"],
    ["Chờ xíu, đang kiếm đồ…", "Hàng về! Hàng về bà con ơi!"],
  ],
  bark: [
    ["Gâu gâu! Dịch ra là: chào nha"],
    ["Gâu! Ai gõ cửa đó? Vô đi, vô đi"],
    ["Gâu gâu gâu! Loa loa loa, có khách!"],
  ],
  lick: [
    ["Lau màn hình giùm nè, hổng lấy tiền"],
    ["Có hột bụi nè, để tui liếm cho"],
    ["Ủa, màn hình sao mằn mặn ta?"],
  ],
  shake: [["Mới tắm xong nè, thơm hông?"], ["Giũ giũ giũ, né ra kẻo ướt!"]],
  tilt: [
    ["Ủa, kẹt chỗ nào hả? Hỏi tui đi"],
    ["Bấm vô tui là tám liền á"],
    ["Đang nghĩ gì dzậy ta?"],
  ],
  drum: [
    ["Sao chưa ai bấm tui? Ngứa chân quá nè"],
    ["Cộc cộc cộc, có ai ở nhà hông?"],
    ["Tui đếm tới ba nha… hai rưỡi… hai bảy lăm…"],
  ],
  beg: [
    ["123 con gà, anh em donate đi mà"],
    ["Tui nhỏ xíu hà, ăn có nửa chén cơm"],
    ["Bấm tui miếng đi, năn nỉ á"],
  ],
  shy: [["Dòm tui hoài, mắc cỡ quá"], ["Đừng nhìn, tui chưa chải lông"]],
  zoom: [["Coi tui lăn nè! Vèoooo"], ["Giao file hoả tốc, né raaa!"]],
  dance: [["Nhạc lên! Lắc theo tui nè"], ["Bên trái hai cái, bên phải hai cái"]],
  sneeze: [
    ["Hắt… hắt…", "Hắt xì! Chắc có ai nhắc tui"],
    ["Ắt… ắt…", "Ắt xì! Có văng trúng ai hông?"],
  ],
  sniff: [["Khịt khịt… ngửi thấy mùi file bự"], ["Khịt khịt… mùi gì mà thơm dzậy ta?"]],
  wink: [["Tám vài câu là thành anh em liền à"], ["Bấm tui đi, tui kể cho nghe cái này"]],
  yawn: [["Im re hà… tui ngủ xíu nghen", "Khò… khò… 123 con gà…"]],
  start: [["Hả?! Ai?! Ai kêu tui đó?"], ["Dạ dạ tui thức, tui đâu có ngủ!"]],
  pet: [["Hihi, nhột quá nhột quá"], ["Đã quá, gãi tai nữa đi"], ["Bấm đi, bấm là tám liền"]],
  drop: [["Quăng đây quăng đây, tui chụp!"], ["File kìa! Thả vô đi, thả vô đi!"]],
  open: [],
  close: [["Đi hả ní? Lát ghé tui nữa nghen"], ["Tám chưa đã mà ní đi rồi hả"]],
  back: [["Đi đâu mà lâu dữ dzậy!"], ["Dzìa rồi, dzìa rồi! Nhớ muốn xỉu"]],
};

const en: Record<Topic, readonly Say[]> = {
  arrive: [
    ["Hiya!!! I'm Cún Nâu!", "You're here! You're really here!"],
    ["Oh hi hi hi!", "Cún Nâu here, my tail is about to fall off!"],
    ["It's you! Hello!", "Cún Nâu has been waiting since breakfast"],
  ],
  hop: [["You came! You came! You came!"], ["So happy I can't stay down!"], ["Boing boing boing"]],
  wave: [["Hello you! High five?"], ["Over here! It's me!"], ["Wave wave wave, see me yet?"]],
  cheer: [["Hooray for you!"], ["Everybody! We have a guest!"], ["Who's the best? You are!"]],
  spin: [
    ["A few spins to celebrate", "Oof… who moved the floor?"],
    ["Watch me dance", "Everything is going round…"],
  ],
  peek: [
    ["Where did I go?", "Peekaboo! Here I am!"],
    ["Bet you can't find me", "Boo! Got you!"],
  ],
  fetch: [
    ["Let me see what I have for you", "You've got mail!"],
    ["One second, digging…", "Special delivery!"],
  ],
  bark: [["Woof woof! That's hello in dog"], ["Woof! Who's there? Oh, you! Come in"]],
  lick: [["Cleaning your screen, no charge"], ["You taste like a nice person"]],
  shake: [["Fresh out of the bath, smell that?"], ["Stand back, I'm shaking it off"]],
  tilt: [["Stuck? Ask me"], ["Press me and we can chat"], ["What are you thinking about?"]],
  drum: [["You haven't pressed me yet"], ["Knock knock, anybody home?"]],
  beg: [["I'm tiny, half a bowl will do"], ["Press me? Pretty please?"]],
  shy: [["You keep looking, I'm blushing"], ["Don't look, I haven't been brushed"]],
  zoom: [["Watch me roll! Wheee"], ["Express delivery, mind your toes!"]],
  dance: [["Music! Shake it with me"], ["Two to the left, two to the right"]],
  sneeze: [["Ah… ah…", "Choo! Somebody's talking about me"]],
  sniff: [["Sniff sniff… is that a big file?"], ["Sniff sniff… what did you have for lunch?"]],
  wink: [["You and me, we're friends now"], ["Press me, I'll tell you a secret"]],
  yawn: [["So quiet… a short nap then", "Zzz… chicken… zzz…"]],
  start: [["Huh?! Who?! Oh, it's you!"], ["I was awake! Totally awake!"]],
  pet: [["Hehe, that tickles"], ["Ohh yes, behind the ear"], ["Press me and we can chat"]],
  drop: [["Throw it, throw it, I'll catch!"], ["A file! Drop it right in!"]],
  open: [],
  close: [["Leaving? Come back soon"], ["So soon? I had more to say"]],
  back: [["You were gone for ages!"], ["You're back! I missed you"]],
};

export const SAYS: Record<Locale, Record<Topic, readonly Say[]>> = { en, vi };

/** The words on its buttons and around the chat. */
export const LABELS: Record<
  Locale,
  { open: string; close: string; chat: string; coming: string; lost: string }
> = {
  en: {
    open: "Chat with Cún Nâu",
    close: "Close the chat",
    chat: "Chat with Cún Nâu",
    coming: "Cún Nâu is on its way…",
    lost: "Cún Nâu got lost. Try again in a bit.",
  },
  vi: {
    open: "Tám với Cún Nâu",
    close: "Đóng khung chat",
    chat: "Khung chat với Cún Nâu",
    coming: "Cún Nâu đang chạy ra…",
    lost: "Cún Nâu đi lạc rồi, lát thử lại nghen.",
  },
};

/** Deals from `cards` in a random order, all of them before any comes again, and never one twice in a row. */
export function dealer<T>(cards: readonly T[], random: () => number = Math.random): () => T {
  let pack: T[] = [];
  let last: T | undefined;
  return () => {
    if (pack.length === 0) {
      pack = [...cards];
      for (let end = pack.length - 1; end > 0; end -= 1) {
        const at = Math.floor(random() * (end + 1));
        [pack[end], pack[at]] = [pack[at] as T, pack[end] as T];
      }
      // Dealt from the end: the card just dealt goes to the bottom.
      if (pack.length > 1 && pack.at(-1) === last) pack.unshift(pack.pop() as T);
    }
    const card = pack.pop() as T;
    last = card;
    return card;
  };
}
