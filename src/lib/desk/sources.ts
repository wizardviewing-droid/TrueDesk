export type MacroNeed = {
  id: string;
  title: string;
  detail: string;
  folder?: boolean;
};

export const MACRO_NEEDS: Record<"ax" | "infotrack" | "kindertons" | "letters" | "transfers", MacroNeed[]> = {
  ax: [
    {
      id: "cases",
      title: "AX case list",
      detail: "The sheet named ax cases. Column A is the matter. Column C is the source reference. It usually sits in the AX Daily Payment macro workbook.",
    },
  ],
  kindertons: [
    {
      id: "cases",
      title: "Kindertons case list",
      detail: "Case key, client, source, fee earner and Kindertons reference. This is the All cases sheet, or All files and files handlers and email data.",
    },
    {
      id: "mail",
      title: "Handler email list",
      detail: "Mailinfo or Email addresses. The name is in column A and the email address is in column B.",
    },
  ],
  infotrack: [],
  letters: [
    {
      id: "bills",
      title: "Letters and bills",
      detail: "Where the Word letters and the success fee bills are saved. The usual folder is Y:\\accounts\\success fee bills\\",
      folder: true,
    },
    {
      id: "lists",
      title: "Saved lists",
      detail: "Where the matter lists are saved, in a year folder and a month folder. Outstanding letters are the files in last month and this month whose name does not contain SENT. The usual folder is Y:\\accounts\\BANK UPLOADS & PAYMENTS\\LETTERS TO BE SENT",
      folder: true,
    },
    {
      id: "emails",
      title: "Email list",
      detail: "The workbook with the Data1 sheet. Column A is the matter number and column B is the email address.",
    },
  ],
  transfers: [
    {
      id: "report",
      title: "Today's report",
      detail: "The accounts export. The usual file is Y:\\accounts\\Transfers\\LATEST RAW DATA.xls",
    },
    {
      id: "sheets",
      title: "Save folder",
      detail: "Select the folder where each day's transfer sheet is saved. Archive reads the last month from this folder. The usual folder is Y:\\accounts\\Transfers",
      folder: true,
    },
  ],
};
