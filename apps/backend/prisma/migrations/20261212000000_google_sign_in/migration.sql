-- "Continue with Google" sign-in.
--
-- An account created through Google has no password until its owner sets one
-- through "Forgot password", so password_hash becomes optional. google_id holds
-- Google's stable account id ("sub"), so a returning Google user is found even
-- if they change the email on their Google account.
--
-- No existing row changes: every current account keeps its password hash, and
-- google_id starts empty.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "google_id" VARCHAR(255),
ALTER COLUMN "password_hash" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "users_google_id_key" ON "users"("google_id");

