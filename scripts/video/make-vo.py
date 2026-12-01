"""Voice-over for the promo videos with Microsoft's neural voices (edge-tts).

Writes scripts/video/vo/<id>.mp3 and <id>.json (word timings for captions).
Run:  python scripts/video/make-vo.py            (all lines)
      python scripts/video/make-vo.py --list     (show English neural voices)
"""
import asyncio, json, os, sys
import edge_tts

HERE = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(HERE, 'vo-script.json'), encoding='utf8'))
OUT = os.path.join(HERE, 'vo')
VOICE = CFG.get('neuralVoice', 'en-US-AndrewMultilingualNeural')
RATE = CFG.get('neuralRate', '+0%')


async def one(line):
    com = edge_tts.Communicate(line['text'], VOICE, rate=RATE, boundary='WordBoundary')
    audio, words = bytearray(), []
    async for chunk in com.stream():
        if chunk['type'] == 'audio':
            audio.extend(chunk['data'])
        elif chunk['type'] == 'WordBoundary':
            words.append({'t': chunk['offset'] / 1e7, 'd': chunk['duration'] / 1e7, 'w': chunk['text']})
    with open(os.path.join(OUT, line['id'] + '.mp3'), 'wb') as f:
        f.write(audio)
    with open(os.path.join(OUT, line['id'] + '.json'), 'w', encoding='utf8') as f:
        json.dump({'text': line['text'], 'voice': VOICE, 'words': words}, f, indent=1)
    end = words[-1]['t'] + words[-1]['d'] if words else 0
    print(f"{line['id']}  {len(audio):>7} bytes  {end:5.2f}s  {line['text']}")


async def main():
    if '--list' in sys.argv:
        for v in await edge_tts.list_voices():
            if v['Locale'].startswith('en-'):
                print(v['ShortName'], v['Gender'], ', '.join(v.get('VoiceTag', {}).get('VoicePersonalities', [])))
        return
    os.makedirs(OUT, exist_ok=True)
    print('voice:', VOICE, RATE)
    for line in CFG['landscape'] + CFG['portrait']:
        await one(line)

asyncio.run(main())
