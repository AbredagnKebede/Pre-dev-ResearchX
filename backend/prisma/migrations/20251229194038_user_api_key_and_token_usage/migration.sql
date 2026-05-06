-- CreateTable
CREATE TABLE "user_api_keys" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" VARCHAR(50) NOT NULL,
    "api_key_encrypted" TEXT NOT NULL,
    "default_chat_model" VARCHAR(100),
    "default_embed_model" VARCHAR(100),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_used_at" TIMESTAMP(6),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "user_api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "llm_token_usage" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "provider" VARCHAR(50) NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "operation" VARCHAR(50) NOT NULL,
    "prompt_tokens" INTEGER NOT NULL,
    "completion_tokens" INTEGER,
    "total_tokens" INTEGER NOT NULL,
    "used_user_api_key" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_token_usage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_user_api_keys_user" ON "user_api_keys"("user_id");

-- CreateIndex
CREATE INDEX "idx_user_api_keys_provider" ON "user_api_keys"("provider");

-- CreateIndex
CREATE UNIQUE INDEX "user_api_keys_user_id_provider_key" ON "user_api_keys"("user_id", "provider");

-- CreateIndex
CREATE INDEX "idx_llm_token_usage_user" ON "llm_token_usage"("user_id");

-- CreateIndex
CREATE INDEX "idx_llm_token_usage_provider" ON "llm_token_usage"("provider");

-- CreateIndex
CREATE INDEX "idx_llm_token_usage_created" ON "llm_token_usage"("created_at");

-- AddForeignKey
ALTER TABLE "user_api_keys" ADD CONSTRAINT "user_api_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_token_usage" ADD CONSTRAINT "llm_token_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
