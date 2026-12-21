import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "./prisma";
import { authConfig } from "@/auth.config";

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        login: { label: "Login", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.login || !credentials?.password) return null;

        const loginValue = (credentials.login as string).trim();
        const passwordValue = credentials.password as string;

        // Try to find user by FIN code first, then by email
        // FIN codes are stored in upper case; accept them typed in any case.
        let user = await prisma.user.findUnique({
          where: { fin: loginValue.replace(/\s/g, "").toUpperCase() },
          include: { group: true },
        });

        if (!user) {
          user = await prisma.user.findFirst({
            where: { email: { equals: loginValue, mode: "insensitive" } },
            include: { group: true },
          });
        }

        if (!user) return null;

        let isValid = await bcrypt.compare(passwordValue, user.password);
        // Students whose password is still their FIN may type it in lower case.
        const finTyped = passwordValue.replace(/\s/g, "").toUpperCase();
        if (!isValid && user.fin && finTyped === user.fin && finTyped !== passwordValue) {
          isValid = await bcrypt.compare(finTyped, user.password);
        }
        if (!isValid) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          fin: user.fin,
          groupName: user.group?.name || null,
        };
      },
    }),
  ],
});
