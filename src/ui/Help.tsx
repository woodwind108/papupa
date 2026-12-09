export function Help({ onClose, is3D }: { onClose(): void; is3D?: boolean }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>遊び方</h2>
        <h3>ルール</h3>
        <ul>
          <li>
            盤面の外にある黒い丸の水源から水が入り、白い丸の排水口へ出ていきます。そのあいだをパイプ一本の流路でつなぎます。
          </li>
          <li>灰色のブロック以外のすべてのマスをちょうど一度ずつ通ります。分岐・交差・独立した閉路は作れません。</li>
          <li>使えるのは直管と曲管だけ。数に制限はありません。</li>
          <li>答えは必ず一つだけで、推測なしに論理的に導けます。</li>
          {is3D && <li>3D では上下の層ともつながります。</li>}
        </ul>
        <h3>操作</h3>
        <ul>
          <li>
            <b>パイプを選ぶ</b>：部品棚から、置きたい向きのパイプを選びます（すべての向きが揃っています）
          </li>
          <li>
            <b>マスをタップ</b>：選んだパイプを置く（別のパイプがあれば置き換え、同じパイプなら外す）
          </li>
          <li>
            <b>右クリック・長押し／「撤去」</b>：パイプを外す
          </li>
          <li>
            <b>スタート</b>：水源から水を流します。水が漏れたり、通らないマスが残ったら失敗。「やりなおす」で配置に戻って直せます
          </li>
          <li>
            <b>「印」</b>：マスの境目をタップして × 接続不可 → ● 接続確定 → なし と切り替え（推論のメモ）
          </li>
          <li>
            <b>ホイール・ピンチ</b>：拡大縮小／<b>ドラッグ</b>：移動
          </li>
          {is3D && (
            <li>
              <b>3D 表示</b>：ドラッグで移動。右上の矢印ボタン（矢印キー、タッチパッドの2本指スワイプでも可）で、盤面をその向きに 90° ずつ回せます。ピンチ・マウスホイールで拡大縮小。↺ で元の向きに戻ります。部品棚の絵は回りませんが、盤面を回していても、部品は絵に見えているとおりの向きで置かれます。左上のボタンで、表示する層（全層・1層目・2層目）を切り替えられます。
            </li>
          )}
        </ul>
        <h3>キー</h3>
        <p className="keys">
          <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> / <kbd>Q</kbd>〜<kbd>R</kbd> / <kbd>A</kbd>〜<kbd>F</kbd> / <kbd>Z</kbd>〜<kbd>V</kbd> パイプの選択（部品棚の並びどおり） <kbd>T</kbd> 撤去 <kbd>M</kbd> 印{' '}
          <kbd>Delete</kbd> 外す <kbd>Space</kbd> スタート{' '}
          <kbd>H</kbd> ヒント <kbd>Ctrl+Z</kbd> 元に戻す <kbd>Ctrl+Shift+Z</kbd> やり直す <kbd>0</kbd> 全体表示
          {is3D && (
            <>
              {' '}
              <kbd>←</kbd> <kbd>↓</kbd> <kbd>↑</kbd> <kbd>→</kbd> 盤面を回す
            </>
          )}
        </p>
        <button onClick={onClose}>閉じる</button>
      </div>
    </div>
  );
}
