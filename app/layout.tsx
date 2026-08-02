import type { Metadata } from "next";
import "./globals.css";

export const metadata:Metadata={title:"Galaxy Siege",description:"An endless neon space defence arcade game.",icons:{icon:"/favicon.svg"}};

export default function RootLayout({children}:{children:React.ReactNode}){
  return <html lang="en"><body>{children}</body></html>;
}
