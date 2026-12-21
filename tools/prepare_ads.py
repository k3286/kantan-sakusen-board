#!/usr/bin/env python3
"""依存 AAR（AdMob・ML Kit OCR）のマニフェストをアプリへ統合する。

Gradle が使えないため手動で統合する（既存3アプリの prepare_*.py と同じ方式）。
使い方: prepare_ads.py <アプリのAndroidManifest.xml> <AAR展開先ディレクトリ>
        <統合後マニフェストの出力先> <pkgs.txt の出力先>
pkgs.txt は「名前<TAB>パッケージ名<TAB>マニフェストパス」形式で、
aapt2 link --extra-packages には第2列を使う。
"""
import copy
import pathlib
import sys
import xml.etree.ElementTree as ET

ANDROID = 'http://schemas.android.com/apk/res/android'
TOOLS = 'http://schemas.android.com/tools'
ET.register_namespace('android', ANDROID)


def q(name):
    return f'{{{ANDROID}}}{name}'


def main():
    src_manifest, libs_dir, out_manifest, out_pkgs = sys.argv[1:5]
    libs_dir = pathlib.Path(libs_dir)

    tree = ET.parse(src_manifest)
    root = tree.getroot()
    app_id = root.get('package')
    assert app_id, 'アプリのマニフェストに package 属性が必要です'
    application = root.find('application')
    # androidx.core を使うため（AAR 側マニフェストでも宣言されるが明示する）
    application.set(q('appComponentFactory'),
                    'androidx.core.app.CoreComponentFactory')

    def fix(el):
        for k, v in list(el.attrib.items()):
            if k.startswith(f'{{{TOOLS}}}'):
                del el.attrib[k]
            elif isinstance(v, str):
                el.attrib[k] = v.replace('${applicationId}', app_id)
        for c in el:
            fix(c)

    fix(root)
    perms = {e.get(q('name')) for e in root.findall('uses-permission')}
    queries = root.find('queries')
    app_children = {(c.tag, c.get(q('name'))) for c in application}
    added = []
    pkgs = []
    seen_pkgs = set()

    for man in sorted(libs_dir.glob('*/AndroidManifest.xml')):
        lib_root = ET.parse(man).getroot()
        fix(lib_root)
        pkg = lib_root.get('package')
        if pkg and pkg not in seen_pkgs:
            pkgs.append(f'{man.parent.name}\t{pkg}\t{man.resolve()}')
            seen_pkgs.add(pkg)
        for e in lib_root:
            if e.tag == 'uses-permission':
                name = e.get(q('name'))
                # ads-api は RECEIVE_BOOT_COMPLETED に tools:node=remove を付けるが、
                # work-runtime の再スケジュール用に残す（既存アプリと同じ判断）。
                if name not in perms:
                    root.insert(list(root).index(application), copy.deepcopy(e))
                    perms.add(name)
                    added.append(('perm', name))
            elif e.tag == 'permission':
                if not any(x.get(q('name')) == e.get(q('name'))
                           for x in root.findall('permission')):
                    root.insert(list(root).index(application), copy.deepcopy(e))
                    added.append(('permission', e.get(q('name'))))
            elif e.tag == 'queries':
                if queries is None:
                    queries = ET.Element('queries')
                    root.insert(list(root).index(application), queries)
                for c in e:
                    queries.append(copy.deepcopy(c))
            elif e.tag == 'application':
                for c in e:
                    key = (c.tag, c.get(q('name')))
                    if key not in app_children:
                        application.append(copy.deepcopy(c))
                        app_children.add(key)
                        added.append((c.tag, c.get(q('name'))))
                    else:
                        # 同じservice/providerが複数AARにある場合（ML Kitの
                        # ComponentDiscoveryService等）はmeta-dataを足す
                        existing = next(x for x in application
                                        if (x.tag, x.get(q('name'))) == key)
                        have = {(m.tag, m.get(q('name'))) for m in existing}
                        for m in c:
                            if (m.tag, m.get(q('name'))) not in have:
                                existing.append(copy.deepcopy(m))
                                added.append((m.tag, m.get(q('name'))))

    ET.indent(tree, '    ')
    tree.write(out_manifest, encoding='utf-8', xml_declaration=True)
    pathlib.Path(out_pkgs).write_text('\n'.join(pkgs) + '\n')
    print('manifest added:', added)
    print('perms:', sorted(perms))
    print('pkgs', len(pkgs))


if __name__ == '__main__':
    main()
