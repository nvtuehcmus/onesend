import type { ReactNode, Ref } from "react";

/*
 * The dog that keeps the corner of the page and opens the chat: a puppy
 * leaning out of a round night-blue window, its paws on the sill. The owner's
 * picture, redrawn as a jointed figure, like a paper puppet: every part that
 * moves is a group with a class of its own, whole even where others hide it.
 * The tricks move the parts (acts.ts), and chat.css says about which joint.
 *
 * One unit is one pixel of that picture: the window is 850 across, its middle
 * at (617, 622), and the sill is at y = 957. What is below the sill is hidden
 * behind the window's lower part, so the dog can duck, and pop up again.
 *
 * Out of its window, with the same head on a body of its own, it runs: that is
 * what there is to see until the chat comes.
 */

const INK = "var(--dog-ink)";
const NIGHT = "var(--dog-night)";
const FUR = "var(--dog-fur)";
const FUR_SHADE = "var(--dog-fur-shade)";
const TUFT = "var(--dog-tuft)";
const CREAM = "var(--dog-cream)";
const CREAM_SHADE = "var(--dog-cream-shade)";
const EAR = "var(--dog-ear)";
const EAR_SHADE = "var(--dog-ear-shade)";
const BLUSH = "var(--dog-blush)";
const TONGUE = "var(--dog-tongue)";
const MAW = "var(--dog-maw)";
const SHINE = "var(--dog-shine)";

/** An outline around a shape, all of it outside: the fill is painted over the inner half. */
const AROUND = { stroke: INK, strokeLinejoin: "round", paintOrder: "stroke" } as const;
const LINE = {
  fill: "none",
  stroke: INK,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** The head, from one corner of the chin up around to the other. The chin itself runs into the chest, with no line between. */
const HEAD =
  "M455 829C425 815 392 795 383 765C392 735 392 705 391 690C389 640 377 600 377 555C377 440 440 313 640 313" +
  "C760 313 845 400 852 550C854 600 870 645 895 690C899 740 850 790 783 820";
const CHIN = "C740 842 690 854 625 854C560 854 500 843 455 829Z";

function LeftEar() {
  return (
    <g className="dog-ear dog-ear-left">
      <path
        d="M480 440C455 405 430 386 398 386C330 386 250 462 212 550C190 603 179 655 179 692C181 775 232 846 291 846C345 846 376 765 376 708C376 600 410 500 480 440Z"
        fill={EAR}
        {...AROUND}
        strokeWidth={40}
      />
      <path
        d="M400 412C372 440 322 520 319 640C318 700 312 786 248 786C220 786 200 768 187 744C203 803 243 846 291 846C345 846 376 765 376 708C376 600 410 500 440 450Z"
        fill={EAR_SHADE}
      />
    </g>
  );
}

function RightEar() {
  return (
    <g className="dog-ear dog-ear-right">
      <path
        d="M720 400C735 350 770 321 815 321C880 321 940 365 985 432C1035 507 1068 570 1068 632C1068 690 1035 744 990 744C945 744 905 695 885 640C860 570 850 450 720 400Z"
        fill={EAR}
        {...AROUND}
        strokeWidth={40}
      />
      <path
        d="M782 354C840 370 868 450 880 520C895 605 930 691 1008 691C1040 691 1060 665 1067 636C1066 692 1035 744 990 744C945 744 905 695 885 640C862 575 850 440 760 370Z"
        fill={EAR_SHADE}
      />
    </g>
  );
}

function Eyes() {
  return (
    <g className="dog-eyes">
      <g className="dog-eye dog-eye-left">
        <ellipse cx={505} cy={612.5} rx={56} ry={61.5} fill={INK} />
        <path
          d="M483 570C463 582 456 610 457 630C458 650 470 674 508 674C480 664 468 635 468 612C468 595 475 580 483 570Z"
          fill={SHINE}
        />
        <circle cx={510.5} cy={586.5} r={19} fill={SHINE} />
        <circle cx={536.5} cy={627.5} r={10} fill={SHINE} />
      </g>
      <g className="dog-eye dog-eye-right">
        <ellipse cx={759} cy={562} rx={54.5} ry={61.5} fill={INK} />
        <path
          d="M770 517C795 530 809 560 809 590C805 610 792 622 771 623C790 605 797 585 797 570C797 550 785 530 770 517Z"
          fill={SHINE}
        />
        <circle cx={740} cy={537.5} r={19} fill={SHINE} />
        <circle cx={775.5} cy={577.5} r={10} fill={SHINE} />
      </g>
    </g>
  );
}

/** Both eyes shut with joy, and crossed out with dizziness, when they are not open. */
function OtherEyes() {
  return (
    <>
      <path
        className="dog-glad dog-glad-left"
        d="M452 634Q500 560 556 624"
        {...LINE}
        strokeWidth={19}
      />
      <path className="dog-glad" d="M708 586Q754 508 812 572" {...LINE} strokeWidth={19} />
      <path
        className="dog-shut"
        d="M452 610Q504 660 558 606M706 560Q760 610 814 552"
        {...LINE}
        strokeWidth={17}
      />
      <path
        className="dog-dizzy"
        d="M470 580L540 648M538 578L472 650M724 530L794 596M792 528L726 598"
        {...LINE}
        strokeWidth={19}
      />
    </>
  );
}

function Face() {
  return (
    <g className="dog-face">
      <path
        d="M605 371C595 371 594 405 590 425C584 455 577 490 578 520C579 555 588 575 588 600C588 625 570 640 550 656C510 690 469 735 469 783C469 803 476 818 486 828C530 845 575 857 625 858C690 857 745 842 790 815C815 795 836 770 836 738C836 690 800 650 745 622C725 612 700 605 687 590C670 570 672 540 664 500C656 460 635 410 617 380C613 373 610 371 605 371Z"
        fill={CREAM}
      />
      <path
        d="M470 801C520 826 570 839 625 839C720 839 800 800 836 743C835 771 815 795 790 815C745 842 690 857 625 858C575 857 530 845 486 828C478 820 472 811 470 801Z"
        fill={CREAM_SHADE}
      />
      <ellipse
        cx={473.5}
        cy={709}
        rx={33}
        ry={20.5}
        transform="rotate(-8 473.5 709)"
        fill={BLUSH}
      />
      <ellipse cx={816} cy={647} rx={31.5} ry={20.5} transform="rotate(-8 816 647)" fill={BLUSH} />
      <g className="dog-look">
        <g className="dog-brows" fill={INK}>
          <path d="M434 528C434 505 458 483 482 483C498 483 497 497 485 498C465 499 451 511 443 526C440 533 434 533 434 528Z" />
          <path d="M718 443C717 433 733 431 742 431C758 432 772 440 778 451C779 458 774 459 770 456C755 446 740 445 728 449C722 450 718 448 718 443Z" />
        </g>
        <Eyes />
        <OtherEyes />
        <g className="dog-snout">
          <g className="dog-mouth">
            <path
              d="M619 724C640 722 655 714 661 703C675 711 695 713 712 709C712 738 700 767 668 767C641 767 624 748 619 724Z"
              fill={MAW}
              {...AROUND}
              strokeWidth={22}
            />
            <path
              className="dog-tongue"
              d="M630 746C640 729 660 719 685 718C695 718 703 720 710 723C706 749 694 767 668 767C650 767 638 759 630 746Z"
              fill={TONGUE}
            />
          </g>
          <path
            d="M588 704C592 716 606 722 622 719C642 715 657 704 659 686C664 699 680 706 698 703C716 701 730 692 732 678"
            {...LINE}
            strokeWidth={13}
          />
          <path
            d="M603 650C602 634 622 620 650 616C680 612 698 622 698 638C697 655 680 680 656 681C630 682 605 670 603 650Z"
            fill={INK}
          />
          <ellipse
            cx={658}
            cy={631.5}
            rx={16.5}
            ry={6.5}
            transform="rotate(-8 658 631.5)"
            fill={SHINE}
          />
          {/* The tongue as it licks the glass, seen from this side of it. */}
          <g className="dog-lap">
            <path
              d="M618 716C606 640 610 540 664 534C720 540 722 640 710 706C680 716 648 720 618 716Z"
              fill={TONGUE}
              {...AROUND}
              strokeWidth={24}
            />
            <path d="M663 690V590" {...LINE} strokeWidth={10} strokeOpacity={0.3} />
          </g>
          <g className="dog-letter">
            <rect
              x={548}
              y={690}
              width={236}
              height={156}
              rx={10}
              fill={SHINE}
              {...AROUND}
              strokeWidth={26}
            />
            <path d="M554 698L666 790L778 698" {...LINE} strokeWidth={12} />
            <circle cx={666} cy={786} r={28} fill="var(--dog-red)" {...AROUND} strokeWidth={18} />
          </g>
        </g>
      </g>
    </g>
  );
}

function Head({ outline }: { outline: string }) {
  return (
    <g className="dog-head">
      <LeftEar />
      <RightEar />
      <path d={outline} {...LINE} strokeWidth={33} />
      <g className="dog-tuft">
        <path
          d="M527 303C522 290 540 286 550 286C560 286 570 289 577 292C570 281 565 266 571 256C577 247 588 246 597 251C613 260 623 277 627 297C632 287 645 275 654 276C663 277 662 288 657 297C653 304 647 311 640 330L580 330C562 319 534 317 527 303Z"
          fill={TUFT}
          {...AROUND}
          strokeWidth={28}
        />
        <path
          d="M571 259C577 247 588 246 597 251C613 260 622 276 626 292C612 280 592 266 571 259Z"
          fill={CREAM_SHADE}
        />
      </g>
      <path d={HEAD + CHIN} fill={FUR} />
      <path
        d="M378 570C386 612 412 650 412 692C410 715 406 735 410 752C418 787 445 800 470 808C474 818 479 824 486 828L455 829C425 815 392 795 383 765C392 735 392 705 391 690C389 640 380 612 378 570Z"
        fill={FUR_SHADE}
      />
      <path
        d="M889 680C886 716 862 746 834 763C828 780 818 793 806 806C850 788 899 744 895 690Z"
        fill={FUR_SHADE}
      />
      <Face />
    </g>
  );
}

/** What is under the head: the chest, down behind the sill. */
function Chest() {
  return (
    <>
      <path
        d="M450 790C428 850 424 900 424 1010H816C818 900 812 850 800 790Z"
        fill={FUR_SHADE}
        {...AROUND}
        strokeWidth={32}
      />
      <path
        d="M577 888C588 872 606 860 640 856L740 800V1010H520C530 950 556 910 577 888Z"
        fill={CREAM_SHADE}
      />
      <path
        d="M566 912C588 886 620 876 656 877C700 880 720 900 716 924C690 940 650 944 620 942C600 940 586 936 560 930Z"
        fill={CREAM}
      />
    </>
  );
}

/** The forearm a raised paw is on, hidden behind the sill while the paw rests on it. */
function Arm({ x, className }: { x: number; className: string }) {
  return (
    <g className={className}>
      <path
        d={`M${x - 84} 1500C${x - 92} 1240 ${x - 78} 1050 ${x - 52} 930C${x - 40} 880 ${x + 40} 880 ${x + 52} 930C${x + 78} 1050 ${x + 92} 1240 ${x + 84} 1500Z`}
        fill={FUR}
        {...AROUND}
        strokeWidth={34}
      />
      <path
        d={`M${x + 52} 930C${x + 78} 1050 ${x + 92} 1240 ${x + 84} 1500H${x + 30}C${x + 44} 1240 ${x + 40} 1060 ${x + 20} 900Z`}
        fill={FUR_SHADE}
      />
    </g>
  );
}

/** The soft side of a paw, seen when it is held up. */
function Pads({ x, y }: { x: number; y: number }) {
  return (
    <g className="dog-pads" fill={BLUSH}>
      <ellipse cx={x} cy={y - 6} rx={40} ry={31} />
      <ellipse cx={x - 52} cy={y + 34} rx={17} ry={21} />
      <ellipse cx={x} cy={y + 48} rx={18} ry={22} />
      <ellipse cx={x + 52} cy={y + 34} rx={17} ry={21} />
    </g>
  );
}

/** A paw, which its arm carries, and which turns over on its own to wave. */
function Hand({ side, children }: { side: "left" | "right"; children: ReactNode }) {
  return (
    <g className={`dog-limb-${side}`}>
      <g className={`dog-hand-${side}`}>{children}</g>
    </g>
  );
}

function LeftPaw() {
  return (
    <Hand side="left">
      <path
        d="M380 925C380 875 425 838 482 838C535 838 571 880 571 930C571 960 545 981 520 981C512 987 498 990 478 990C458 990 445 985 437 980C405 980 380 955 380 925Z"
        fill={CREAM}
        {...AROUND}
        strokeWidth={30}
      />
      <path
        d="M381 913C390 940 412 951 430 952C445 958 460 964 478 964C495 964 510 956 520 949C545 940 560 922 568 904C577 945 560 978 520 981C512 987 498 990 478 990C458 990 445 985 437 980C405 980 376 955 381 913Z"
        fill={CREAM_SHADE}
      />
      <path
        d="M437 914C427 932 425 962 430 996H466C448 980 442 950 445 916C445 911 440 909 437 914ZM507 914C512 945 512 974 498 996H536C522 972 526 940 515 915C513 910 507 909 507 914Z"
        fill={INK}
      />
      <Pads x={476} y={904} />
    </Hand>
  );
}

function RightPaw() {
  return (
    <Hand side="right">
      <path
        d="M669 925C669 875 712 833 766 833C820 833 858 878 858 920C858 950 830 976 808 976C800 982 785 985 765 985C748 985 735 982 726 978C695 978 669 955 669 925Z"
        fill={CREAM}
        {...AROUND}
        strokeWidth={30}
      />
      <path
        d="M674 898C680 930 705 946 727 946C740 952 755 956 770 956C785 955 798 949 806 944C832 936 850 916 852 892C868 930 845 972 808 976C800 982 785 985 765 985C748 985 735 982 726 978C690 976 662 946 674 898Z"
        fill={CREAM_SHADE}
      />
      <path
        d="M730 913C720 930 716 960 722 992H758C740 975 735 948 738 915C738 910 733 908 730 913ZM797 916C801 945 800 970 786 990H824C810 968 815 938 805 916C803 911 797 911 797 916Z"
        fill={INK}
      />
      <Pads x={764} y={900} />
    </Hand>
  );
}

const TAIL =
  "M850 830C920 884 1000 884 1042 846C1068 822 1078 798 1086 770C1098 730 1160 742 1154 790C1142 890 1080 980 980 980C920 978 860 956 820 920Z";

const HEART = "M0 14C-10-14-54-8-54 24C-54 54-24 72 0 96C24 72 54 54 54 24C54-8 10-14 0 14Z";
const STAR = "M0-44L13-14L46-11L21 10L28 42L0 25L-28 42L-21 10L-46-11L-13-14Z";
const QUESTION = "M960 190C960 130 1060 124 1062 190C1062 240 1010 236 1010 290M1010 352V354";

const ALARM = "M1010 120V250M1010 340V342";

export function Dog({ ref }: { ref?: Ref<SVGSVGElement> }) {
  return (
    <svg ref={ref} aria-hidden viewBox="157 180 934 880" className="dog">
      <clipPath id="dog-sill">
        <rect x={-1500} y={-2000} width={4200} height={2957} />
      </clipPath>
      <ellipse className="dog-shadow" cx={617} cy={1062} rx={330} ry={22} fill={INK} />
      <g className="dog-ball">
        <g className="dog-spin">
          <g className="dog-tail">
            <path d={TAIL} fill={FUR} {...AROUND} strokeWidth={40} />
            <path
              d="M1072 810C1078 798 1082 785 1086 770C1098 730 1160 742 1154 790C1150 826 1139 860 1122 890C1100 872 1082 842 1072 810Z"
              fill={CREAM}
            />
          </g>
          <circle className="dog-disc" cx={617} cy={622} r={425} fill={NIGHT} />
          <g clipPath="url(#dog-sill)">
            <g className="dog-duck">
              <Chest />
              <Head outline={HEAD} />
            </g>
            <Arm x={476} className="dog-limb-left" />
            <Arm x={764} className="dog-limb-right" />
          </g>
          <path d="M366 957H868" {...LINE} strokeWidth={13} />
          <LeftPaw />
          <RightPaw />
        </g>
      </g>
      {/* What floats around it: barks, a question, dizzy stars, drops shaken off, hearts, and sleep. */}
      <g className="dog-bark" {...LINE} stroke="var(--dog-red)" strokeWidth={30}>
        <path d="M130 560L20 520M110 650H-10M130 740L20 780" />
      </g>
      <g className="dog-wonder">
        <path d={QUESTION} {...LINE} stroke={SHINE} strokeWidth={76} />
        <path d={QUESTION} {...LINE} stroke="var(--dog-red)" strokeWidth={40} />
      </g>
      <g className="dog-alarm">
        <path d={ALARM} {...LINE} stroke={SHINE} strokeWidth={76} />
        <path d={ALARM} {...LINE} stroke="var(--dog-red)" strokeWidth={40} />
      </g>
      <g className="dog-stars" fill="var(--dog-star)" {...AROUND} strokeWidth={22}>
        <path transform="translate(440 150)" d={STAR} />
        <path transform="translate(622 90) scale(1.25)" d={STAR} />
        <path transform="translate(804 130)" d={STAR} />
      </g>
      <g className="dog-drops" fill="var(--dog-water)" {...AROUND} strokeWidth={18}>
        <path d="M150 300Q96 350 130 376Q176 380 150 300ZM1120 320Q1170 370 1136 400Q1092 400 1120 320ZM330 130Q270 160 290 196Q340 208 330 130ZM920 110Q976 140 960 178Q910 190 920 110ZM90 560Q36 600 66 630Q110 636 90 560ZM1160 560Q1212 604 1180 636Q1136 636 1160 560Z" />
      </g>
      <g className="dog-hearts" fill="var(--dog-red)" {...AROUND} strokeWidth={20}>
        {[0, 1, 2].map((at) => (
          <path key={at} className="dog-heart" d={HEART} />
        ))}
      </g>
      <g className="dog-zzz" fill={SHINE} {...AROUND} strokeWidth={18}>
        {[0, 1, 2].map((at) => (
          <path key={at} className="dog-z" d="M-46-46H46V-18L-8 26H46V56H-50V26L4-18H-46Z" />
        ))}
      </g>
    </svg>
  );
}

/** A leg of the running dog as it stands, from its joint, at (0, 0), down to its paw. */
const LEG =
  "M-84 -6C-84 -54 -48 -84 0 -84C48 -84 84 -54 82 -6C78 60 60 112 58 164C112 176 116 268 56 272H-34" +
  "C-86 268 -90 196 -56 166C-58 112 -82 60 -84 -6Z";

/** One swings about its joint, which the body's fur covers. */
function Leg({
  x,
  y,
  className,
  fur = FUR,
  paw = CREAM,
}: {
  x: number;
  y: number;
  className: string;
  fur?: string;
  paw?: string;
}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={className}>
        <path d={LEG} fill={fur} {...AROUND} strokeWidth={36} />
        <path
          d="M58 164C112 176 116 268 56 272H-34C-86 268 -90 196 -56 166C-20 182 24 180 58 164Z"
          fill={paw}
        />
        <path
          d="M32 272C26 252 26 234 30 220M72 266C64 248 62 232 64 216"
          {...LINE}
          strokeWidth={12}
        />
      </g>
      <circle r={108} fill={fur} />
    </g>
  );
}

/** The dog out of its window and running, over ground that goes by. */
export function RunningDog() {
  return (
    <svg aria-hidden viewBox="-190 70 1430 1220" className="dog dog-running">
      <path
        className="run-ground"
        d="M-190 1258H1240"
        {...LINE}
        stroke="currentColor"
        strokeWidth={14}
      />
      <g fill="currentColor">
        {[0, 1, 2].map((at) => (
          <circle key={at} className="run-dust" r={52} />
        ))}
      </g>
      <ellipse className="run-shadow" cx={430} cy={1236} rx={360} ry={22} fill={INK} />
      <g className="run-hop">
        <g className="run-rock">
          <g className="run-trunk">
            <Leg x={290} y={955} className="run-hind run-far" fur={FUR_SHADE} paw={CREAM_SHADE} />
            <Leg x={610} y={955} className="run-fore run-far" fur={FUR_SHADE} paw={CREAM_SHADE} />
            <g className="run-tail">
              <path
                d="M200 860C90 850 -20 780 -42 660C-50 606 14 594 36 640C64 712 130 752 230 770Z"
                fill={FUR}
                {...AROUND}
                strokeWidth={36}
              />
              <path
                d="M-42 660C-50 606 14 594 36 640C46 664 58 686 74 706C40 720 0 728 -24 726C-32 706 -38 684 -42 660Z"
                fill={CREAM}
              />
            </g>
            <path
              d="M600 780C720 830 750 940 700 1010C650 1076 520 1084 400 1078C250 1074 118 1050 102 930C92 830 150 764 250 752C370 740 480 750 600 780Z"
              fill={FUR}
              {...AROUND}
              strokeWidth={36}
            />
            <path
              d="M102 930C118 1050 250 1074 400 1078C520 1084 650 1076 700 1010C640 1040 540 1046 420 1040C270 1034 150 1010 102 930Z"
              fill={FUR_SHADE}
            />
            <path
              d="M620 790C722 832 750 940 700 1010C672 1046 620 1064 560 1072C590 1010 560 900 560 860C560 830 590 800 620 790Z"
              fill={CREAM}
            />
            <Leg x={224} y={938} className="run-hind" />
            <Leg x={568} y={945} className="run-fore" />
          </g>
          <Head outline={HEAD + CHIN} />
        </g>
      </g>
    </svg>
  );
}
