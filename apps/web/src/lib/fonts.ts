import { Bricolage_Grotesque, Instrument_Sans } from "next/font/google";

/** The two typefaces of the public pages. */
const heading = Bricolage_Grotesque({ subsets: ["latin"], variable: "--site-heading" });
const text = Instrument_Sans({ subsets: ["latin"], variable: "--site-text" });

export const siteFonts = `${heading.variable} ${text.variable}`;
