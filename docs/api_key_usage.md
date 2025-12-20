```typescript
const { OpenAI } = require("openai");

const client = new OpenAI({
    apiKey: "YOUR_POE_API_KEY",  // or process.env.POE_API_KEY
    baseURL: "https://api.poe.com/v1",
});

const chat = await client.chat.completions.create({
    model: "gpt-5.1-instant",
    messages: [{
      role: "user",
      content: "Create a nutritious, high-protein recipe using chicken, broccoli, and sweet potatoes"
    }]
});

console.log(chat.choices[0].message.content);
```

```typescript
const { OpenAI } = require("openai");

const client = new OpenAI({
    apiKey: "YOUR_POE_API_KEY",  // or process.env.POE_API_KEY
    baseURL: "https://api.poe.com/v1",
});

const chat = await client.chat.completions.create({
    model: "claude-sonnet-3.7",
    messages: [{
      role: "user",
      content: "How would you explain the process of photosynthesis to a 5-year-old?"
    }]
});

console.log(chat.choices[0].message.content);
```

```typescript
import { GoogleGenAI } from "@google/genai";

// The client gets the API key from the environment variable `GEMINI_API_KEY`.
const ai = new GoogleGenAI({});

async function main() {
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: "Explain how AI works in a few words",
  });
  console.log(response.text);
}

main();
```