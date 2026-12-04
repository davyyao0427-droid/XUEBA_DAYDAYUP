package cn.xueba.client.core.network

/** Reuse the published question mix with words from the requested sample unit and level. */
internal fun vocabQuestions(template: List<Question>, source: List<Word>, unit: List<Word>, level: Int): List<Question> {
    require(unit.size == source.size && unit.isNotEmpty())
    val pairs = source.mapIndexed { index, word -> word to unit[(index + level - 1) % unit.size] }
    val words = pairs.associate { (before, after) -> before.wordId to after }
    val choices = buildMap {
        for ((before, after) in pairs) {
            put(before.english, after.english)
            put(before.chinese, after.chinese)
            put(before.imagePath, after.imagePath)
        }
    }
    return template.map { question ->
        val word = words.getValue(question.itemId)
        question.copy(itemId = word.wordId, word = word, options = question.options.map(choices::getValue),
            left = question.left.map(choices::getValue), answer = question.answer.map(choices::getValue))
    }
}
