"""Produce small, deterministic fixtures for both SDKs; not a validator."""
import base64
import json

SEEDS = (0xC0FFEE, 0x51A7E, 0x0A15)
SAMPLES = 8
LEGACY = '0.1.0'
V1 = '1.0.0'


class Sequence:
    def __init__(self, seed):
        self.state = seed

    def below(self, bound):
        # Stable on every host/Python version, not a randomness source for SDKs.
        self.state = (1664525 * self.state + 1013904223) & 0xffffffff
        return (self.state >> 16) % bound


def metadata(name, profile, description):
    return {
        'ois_version': profile, 'id': 'https://example.org/generated/' + name,
        'version': '1.2.0', 'name': name, 'description': description, 'license': 'CC0-1.0',
    }


def markdown(idea, extension='', body='# Example', newline='\n'):
    front = json.dumps(idea, ensure_ascii=False)
    if extension:
        front = front[:-1] + ',' + extension + '}'
    return newline.join(('---', front, '---', body, ''))


def graph(seq, label):
    count = 4 + seq.below(6)
    switch = 1 + seq.below(count)
    nodes = [metadata(f'{label}-{i:02d}', V1 if i < switch else LEGACY, 'Generated graph')
             for i in range(count)]
    for i, node in enumerate(nodes):
        targets = [j for j in range(i + 1, count) if seq.below(3) == 0]
        if i == 0:
            targets = sorted(set([1, 2, *targets]))
        node['dependencies'] = [
            {'id': nodes[j]['id'], 'version': nodes[j]['version'], 'alias': f'node-{j:02d}'}
            for j in targets
        ]
    # Compute closure from the generated records, independent of either SDK.
    by_id = {node['id']: node for node in nodes}
    reached = set()
    pending = list(nodes[0]['dependencies'])
    while pending:
        target = pending.pop()['id']
        if target not in reached:
            reached.add(target)
            pending.extend(by_id[target]['dependencies'])
    return {
        'nodes': nodes, 'reachable': sorted(reached),
        'target': sorted(reached)[seq.below(len(reached))],
    }


def corpus():
    result = []
    for seed in SEEDS:
        seq = Sequence(seed)
        for sample in range(SAMPLES):
            label = f'{seed:06x}-{sample:02d}'
            phrase = ('café', '日本語', 'Straße', 'Ελληνικά')[seq.below(4)]
            idea = metadata(label, (LEGACY, V1)[seq.below(2)], phrase + ' sample')
            valid = markdown(idea, body='# ' + phrase, newline=('\n', '\r\n')[seq.below(2)])
            invalid, error = [
                (markdown(idea, extension='"license":"CC0-1.0"'), 'INVALID_YAML'),
                (markdown(idea, body=' \t'), 'INVALID_METADATA'),
                (markdown({**idea, 'version': '01.2.0'}), 'INVALID_METADATA'),
                (markdown({**idea, 'ois_version': '9.0.0'}), 'UNSUPPORTED_OIS_VERSION'),
            ][seq.below(4)]
            files = {
                f'assets/{index}-{phrase}.bin': base64.b64encode(
                    bytes(seq.below(256) for _ in range(seq.below(192))),
                ).decode('ascii')
                for index in range(1 + seq.below(5))
            }
            result.append({
                'label': label, 'markdown': valid, 'invalid': invalid, 'error': error,
                'body': '# ' + phrase, 'zip_files': files, 'truncate': 1 + seq.below(21),
                'graph': graph(seq, label),
                'markdown_offset': seq.below(len(valid.encode('utf-8'))), 'zip_offset': seq.below(65536),
                'bit': 1 << seq.below(8),
            })
    return result


if __name__ == '__main__':
    print(json.dumps(corpus(), separators=(',', ':')))
