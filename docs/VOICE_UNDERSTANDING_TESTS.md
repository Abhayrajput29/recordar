# Voice Understanding Tests

## Text-Transcript Evaluation (Verified)

Datasets `data/training/voice_transcription.jsonl` and `data/evaluation/voice_transcription.jsonl` cover:
- Mid-sentence self-corrections (*"kal subah 7 nahi 8 baje..."*, *"actually parso..."*)
- Name corrections (*"Rahul, no Rohit"*)
- Filler words and `[noise]` artifacts
- Multi-task voice transcripts
- Incomplete / low-confidence transcripts (must trigger clarification rather than guessing)

## Real Audio File Testing Status: **NOT RUN**

End-to-end audio-file transcription accuracy (actual `.ogg`/Opus WhatsApp voice notes with background noise, accents, and Hindi-English code-switching) requires real recorded audio fixtures sent through a configured Whisper/audio transcription provider and is honestly marked **NOT RUN** until real audio samples are supplied.

Note: On Google Gemini's OpenAI-compatible endpoint, text chat (`gemini-2.5-flash`) is live-verified; dedicated audio transcription (`OPENAI_TRANSCRIPTION_MODEL`) should be paired with OpenAI credits or a free Groq `whisper-large-v3-turbo` key when testing live WhatsApp voice notes.
